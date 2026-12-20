import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { build } from 'esbuild';
import {restorableDeviceDrafts} from '../lib/trips/guest-drafts.ts';

const origin = 'http://127.0.0.1:49999';
const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const trip = '11111111-1111-4111-8111-111111111111';
const destination = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const otherDestination = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const guide = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const runId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const outsider = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const ownerPath = '/api/trips/' + trip + '/matched-guides';
const publicPath = '/api/public-guides/matched';
const devicePath = publicPath + '?destinationId=' + destination + '&cityId=Q8646';
const publicEnv = { KINNSO_TRIP_INTENT_PUBLIC_ENABLED: 'true' };

function bundle(path) {
  return build({
    entryPoints: [fileURLToPath(new URL('../app/api/' + path + '/route.ts', import.meta.url))],
    bundle: true, write: false, format: 'cjs', platform: 'node',
    plugins: [{
      name: 'session-and-observation-ports',
      setup(builder) {
        builder.onResolve({ filter: /supabase\/server$/ }, () => ({ path: 'session', namespace: 'ports' }));
        builder.onResolve({ filter: /telemetry\/server$/ }, () => ({ path: 'observe', namespace: 'ports' }));
        builder.onResolve({ filter: /journey-flow\/write$/ }, () => ({ path: 'journey-write', namespace: 'ports' }));
        builder.onLoad({ filter: /.*/, namespace: 'ports' }, ({ path }) => ({
          loader: 'js', contents: path === 'session'
            ? 'export const serverClient = () => globalThis.openSession();'
            : path === 'journey-write'
              ? 'export const confirmedJourney = async () => ({}); export const confirmedTripId = data => data?.id;'
              : 'export const observeRequest = () => {}; export async function timedRpc(_client, name, args) { return globalThis.captureTimedRpc(name, args); } export async function successEvent() {}',
        }));
      },
    }],
  });
}

const ownerRoute = () => bundle('trips/[id]/matched-guides');
const publicRoute = () => bundle('public-guides/matched');
const importRoute = () => bundle('trips/import');

async function route(bundleRoute, options = {}) {
  const compiled = await bundleRoute();
  const rpcCalls = [];
  const calls = [];
  const requests = [];
  const matches = [];
  const timedCalls = [];
  let sessions = 0;
  let member = options.member ?? true;
  let approvals = options.approvals ?? [{ destination_id: destination }];
  const queued = options.sessions ? [...options.sessions] : null;
  const sessionClient = raw => {
    const spec = raw ?? { anonymous: options.anonymous === true, ...(options.session ?? {}) };
    const id = spec.id ?? owner;
    const allowed = () => typeof spec.member === 'function' ? spec.member() : (spec.member ?? member);
    return {
      auth: { getUser: async () => ({ data: { user: spec.anonymous ? null : { id } }, error: null }) },
      rpc: async (name, args) => {
        rpcCalls.push([name, args?.p_trip_id]);
        calls.push({ name, args });
        if (name === 'kinnso_actor') return { data: { id, roles: [] }, error: null };
        if (name === 'can_use_kinnso_traveller_pilot') {
          return { data: allowed() && args?.p_run_id === (options.runId ?? runId), error: null };
        }
        if (name === 'is_kinnso_traveller_pilot_place') {
          return { data: allowed() && args?.p_run_id === (options.runId ?? runId) && options.reviewedPlace !== false, error: null };
        }
        assert.equal(name, 'get_trip_snapshot');
        if (options.rpcError) return { data: null, error: options.rpcError };
        if (options.wrongOwner) return { data: null, error: { message: 'trip_not_found' } };
        return {
          data: options.snapshot ?? { id: trip, destinationId: destination, title: 'Private title', days: [] },
          error: null,
        };
      },
    };
  };
  const fetch = async (url, init) => {
    assert.equal(init.headers.Authorization, undefined);
    requests.push(new URL(url));
    if (url.pathname.endsWith('/kinnso_guide') && matches.length) return Response.json({
      kind: 'itinerary', id: guide, title: 'Public guide', destinationId: destination,
      version: 1, publishedAt: '2025-01-01T00:00:00Z', creator: {id: owner, name: 'Author', handle: 'weekend-walks'},
      days: [{id: 'day', offset: 0, title: 'Day', stops: [{
        id: 'stop', title: 'Stop', description: '', position: 0, placeId: otherDestination,
        source: null, startMinuteOfDay: null, durationMinutes: null,
      }]}],
    });
    if (url.pathname.endsWith('/kinnso_guide')) return Response.json({kind:'summary',id:guide,title:'Public guide',summary:'',destinationId:destination});
    if (url.pathname.endsWith('/kinnso_trip_destination_approvals')) {
      const city = url.searchParams.get('city_qid');
      const value = typeof approvals === 'function' ? approvals(city) : approvals;
      return value instanceof Response ? value : Response.json(value);
    }
    if (url.pathname === '/rest/v1/creators') return Response.json([{ id: owner }]);
    const exact = url.pathname === '/rest/v1/rpc/kinnso_trip_guides_by_places';
    if (exact) matches.push(JSON.parse(init.body));
    else assert.equal(url.pathname, '/rest/v1/guides');
    if (options.unavailable) return new Response(null, { status: 503 });
    return Response.json([{
      ...(exact ? {matched_place_ids: [otherDestination], version: 1} : {}),
      id: guide, destination_id: destination, creator_id: owner, creator_handle: 'weekend-walks',
      title: 'Public guide', summary: '', city: 'Hong Kong', cover_url: null, saves_count: 0,
      status: 'published', published_at: '2025-01-01T00:00:00Z', synthetic: false,
      trip_match_visible: true, creator_email: 'private',
    }]);
  };
  const module = { exports: {} };
  runInContext(compiled.outputFiles[0].text, createContext({
    module, exports: module.exports, Request, Response, URL, URLSearchParams, Buffer, TextDecoder,
    AbortSignal, crypto, performance, fetch,
    openSession: () => { sessions++; return sessionClient(queued ? queued.shift() : undefined); },
    captureTimedRpc: (name, args) => {
      timedCalls.push([name, args]);
      return { data: options.importResult ?? { id: trip, title: 'Imported trip', timezone: 'Asia/Hong_Kong', startDate: null,
        status: 'planning', revision: 1, destinationId: destination, days: [], media: [], overrides: [], pendingPhotos: [] }, error: null };
    },
    process: { env: {
      KINNSO_ENVIRONMENT: 'local', KINNSO_SUPABASE_URL: origin,
      KINNSO_APPROVED_SUPABASE_ORIGIN: origin, KINNSO_LEGACY_AUTH_ORIGIN: origin,
      KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture', KINNSO_ENABLED_CAPABILITIES: 'trips',
      KINNSO_TRIP_GUIDE_MATCHING_ENABLED: options.disabled ? 'false' : 'true',
      ...(options.pilot ? {
        KINNSO_TRAVELLER_PILOT_RUN_ID: options.runId ?? runId,
        KINNSO_TRAVELLER_PILOT_CITY_IDS: options.cityIds ?? 'Q8646',
      } : {}),
      ...options.env,
    } },
  }));
  return {
    get: (path, id = trip, headers) => module.exports.GET(new Request(origin + path, { headers }), { params: Promise.resolve({ id }) }),
    post: (path, body) => module.exports.POST(new Request(origin + path, {
      method: 'POST',
      headers: { Host: new URL(origin).host, Origin: origin, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })),
    rpcCalls, calls, requests, matches, timedCalls, sessions: () => sessions,
    revoke: () => { member = false; },
    setApprovals: value => { approvals = value; },
  };
}

test('the account endpoint matches the owner snapshot destination even if the caller sends a different one', async () => {
  const h = await route(ownerRoute, { env: publicEnv });
  const response = await h.get(ownerPath + '?destinationId=' + otherDestination + '&cityLabel=Taipei');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.equal(response.headers.get('vary'), 'Cookie');
  const { data } = await response.json();
  assert.equal(data.status, 'ready');
  assert.deepEqual(data.items.map(item => item.id), [guide]);
  assert.equal(data.items[0].creator_email, undefined);
  assert.deepEqual(h.rpcCalls, [['kinnso_actor', undefined], ['get_trip_snapshot', trip]]);
  assert.equal(h.requests[0].searchParams.get('destination_id'), 'eq.' + destination);
});

test('anonymous, nonowner and invalid trip reads cannot reach the guide reader', async () => {
  for (const [options, id, status] of [
    [{ anonymous: true }, trip, 401],
    [{ rpcError: { message: 'trip_not_found' } }, trip, 404],
    [{}, 'invalid', 404],
  ]) {
    const h = await route(ownerRoute, { ...options, env: publicEnv });
    assert.equal((await h.get(ownerPath, id)).status, status);
    assert.equal(h.requests.length, 0);
  }
});

test('an unlinked account trip cannot use its title or a supplied city to match guides', async () => {
  const h = await route(ownerRoute, { env: publicEnv, snapshot: { id: trip, destinationId: null, title: 'Hong Kong' } });
  const response = await h.get(ownerPath + '?destinationId=' + destination + '&cityLabel=Hong+Kong');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, { status: 'empty', items: [] });
  assert.equal(h.requests.length, 0);
});

test('a malformed or mismatched owner snapshot cannot select a destination', async () => {
  for (const snapshot of [{ id: guide, destinationId: destination }, { id: trip, destinationId: 'Q8646' }]) {
    const h = await route(ownerRoute, { env: publicEnv, snapshot });
    const response = await h.get(ownerPath);
    assert.equal(response.status, 503);
    assert.equal(h.requests.length, 0);
  }
});

test('the device endpoint confirms the public city mapping before reading cards', async () => {
  const h = await route(publicRoute, { anonymous: true, env: publicEnv });
  const response = await h.get(devicePath);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), {
    ok: true,
    data: { status: 'ready', items: [{
      id: guide, title: 'Public guide', summary: '', city: 'Hong Kong', coverUrl: null,
      creatorHandle: 'weekend-walks', savesCount: 0, match: {kind: 'destination', matchedPlaceIds: []},
    }] },
  });
  assert.equal(h.sessions(), 0);
  assert.equal(h.requests[0].searchParams.get('city_qid'),'eq.Q8646');
  assert.equal(h.requests[1].searchParams.get('destination_id'), 'eq.' + destination);
  assert.equal(h.requests[1].searchParams.has('trip_match_city'), false);
});

test('the public endpoint rejects ambiguous, missing and invalid inputs without reading guides', async () => {
  const h = await route(publicRoute, { env: publicEnv });
  for (const query of [
    '', '?destinationId=' + destination, '?destinationId=' + destination + '&cityId=Q0', '?destinationId=', '?destinationId=Q8646', '?destinationId=' + 'a'.repeat(1000),
    '?destinationId=' + destination + '&destinationId=' + destination,
    '?destinationId=' + destination + '&cityLabel=Hong+Kong',
  ]) {
    assert.equal((await h.get(publicPath + query)).status, 400);
  }
  assert.equal(h.requests.length, 0);
  assert.equal(h.sessions(), 0);
});

test('both endpoints expose unavailable shelves when the reader is disabled or unavailable', async () => {
  for (const [buildRoute, path] of [[ownerRoute, ownerPath], [publicRoute, devicePath]]) {
    for (const options of [{ disabled: true }, { unavailable: true }]) {
      const h = await route(buildRoute, { ...options, env: publicEnv });
      const response = await h.get(path);
      assert.deepEqual((await response.json()).data, { status: 'unavailable', items: [] });
      assert.equal(h.requests.length, options.disabled ? 0 : buildRoute===publicRoute ? 2 : 1);
    }
  }
});

test('consistent forged and revoked device destinations never reach recommendation reads', async()=>{
  for(const approvals of [[],[{destination_id:otherDestination}]]) {
    const h=await route(publicRoute,{approvals,env:publicEnv});
    const [restored]=restorableDeviceDrafts([{
      id:trip,ownerId:'guest-test',purpose:'personal',origin:'manual',title:'My itinerary',timezone:'UTC',
      startDate:null,days:[{offset:0,title:'First day',stops:[]}],pendingPhotos:[],
      tripIntent:{planSource:'city',locale:'en',cityId:'Q8646',destinationId:destination},destinationId:destination,
    }]);
    assert.equal(restored.days[0].title,'First day');
    const response=await h.get(publicPath+'?destinationId='+restored.destinationId+'&cityId='+restored.tripIntent.cityId);
    assert.equal(response.status,200);
    assert.deepEqual((await response.json()).data,{status:'unavailable',items:[]});
    assert.equal(h.requests.length,1);
    assert.ok(h.requests[0].pathname.endsWith('/kinnso_trip_destination_approvals'));
  }
});

test('enabled matching is closed without pilot settings or an exact public opt-in', async () => {
  for (const [buildRoute, path] of [[publicRoute, devicePath], [ownerRoute, ownerPath]]) {
    for (const env of [
      {},
      { KINNSO_TRAVELLER_PILOT_RUN_ID: '', KINNSO_TRAVELLER_PILOT_CITY_IDS: '  ' },
      { KINNSO_TRIP_INTENT_PUBLIC_ENABLED: ' true ' },
    ]) {
      const h = await route(buildRoute, { env });
      const response = await h.get(path);
      assert.equal(response.status, 403);
      assert.equal((await response.json()).code, 'FORBIDDEN');
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      assert.equal(response.headers.get('vary'), 'Cookie');
      assert.equal(h.sessions(), 0);
      assert.equal(h.requests.length, 0);
    }
  }
});

test('any pilot setting takes precedence over the public opt-in for both endpoints', async () => {
  for (const [buildRoute, path] of [[publicRoute, devicePath], [ownerRoute, ownerPath]]) {
    for (const env of [
      { ...publicEnv, KINNSO_TRAVELLER_PILOT_RUN_ID: runId },
      { ...publicEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646' },
      { ...publicEnv, KINNSO_TRAVELLER_PILOT_RUN_ID: 'typo', KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646' },
    ]) {
      const h = await route(buildRoute, { env });
      assert.equal((await h.get(path)).status, 403);
      assert.equal(h.requests.length, 0);
    }
    const h = await route(buildRoute, { pilot: true, member: false, env: publicEnv });
    assert.equal((await h.get(path)).status, 403);
    assert.equal(h.requests.length, 0);
    assert.equal(h.calls.at(-1).name, 'can_use_kinnso_traveller_pilot');
  }
});

test('mapping outages show retryable shelves only to authorized members while denials and blank configs stay closed', async () => {
  for (const [buildRoute, path] of [[publicRoute, devicePath], [ownerRoute, ownerPath]]) {
    const outage = await route(buildRoute, {
      pilot: true, cityIds: 'Q8646,Q1867', approvals: () => new Response(null, { status: 503 }),
    });
    const response = await outage.get(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.equal(response.headers.get('vary'), 'Cookie');
    assert.deepEqual(await response.json(), { ok: true, data: { status: 'unavailable', items: [] } });
    assert.equal(outage.requests.filter(request => request.pathname === '/rest/v1/guides').length, 0);
    assert.equal(outage.calls.filter(call => call.name === 'can_use_kinnso_traveller_pilot').length, 1);

    const unapproved = await route(buildRoute, { pilot: true, cityIds: 'Q8646,Q1867', approvals: [] });
    assert.equal((await unapproved.get(path)).status, 403);
    assert.equal(unapproved.requests.filter(request => request.pathname === '/rest/v1/guides').length, 0);

    const outsider = await route(buildRoute, {
      pilot: true, member: false, cityIds: 'Q8646,Q1867', approvals: () => new Response(null, { status: 503 }),
    });
    assert.equal((await outsider.get(path)).status, 403);
    assert.equal(outsider.requests.length, 0);

    const blank = await route(buildRoute, { env: { ...publicEnv, KINNSO_TRAVELLER_PILOT_CITY_IDS: '   ' } });
    assert.equal((await blank.get(path)).status, 403);
    assert.equal(blank.sessions(), 0);
    assert.equal(blank.requests.length, 0);
  }
});

test('partial mapping outages keep healthy cities available and resolve unresolved requests unavailable', async () => {
  const partial = city => city === 'eq.Q8646' ? [{ destination_id: destination }] : new Response(null, { status: 503 });
  const healthyPublic = await route(publicRoute, { pilot: true, cityIds: 'Q8646,Q1867', approvals: partial });
  const publicResponse = await healthyPublic.get(devicePath);
  assert.equal(publicResponse.status, 200);
  assert.equal((await publicResponse.json()).data.status, 'ready');
  assert.equal(healthyPublic.requests.filter(request => request.pathname === '/rest/v1/guides').length, 1);

  const downPublic = await route(publicRoute, { pilot: true, cityIds: 'Q8646,Q1867', approvals: partial });
  const downCity = publicPath + '?destinationId=' + otherDestination + '&cityId=Q1867';
  const downResponse = await downPublic.get(downCity);
  assert.equal(downResponse.status, 200);
  assert.deepEqual(await downResponse.json(), { ok: true, data: { status: 'unavailable', items: [] } });
  assert.equal(downPublic.requests.filter(request => request.pathname === '/rest/v1/guides').length, 0);

  const healthyOwner = await route(ownerRoute, { pilot: true, cityIds: 'Q8646,Q1867', approvals: partial });
  const ownerResponse = await healthyOwner.get(ownerPath);
  assert.equal(ownerResponse.status, 200);
  assert.equal((await ownerResponse.json()).data.status, 'ready');
  assert.equal(healthyOwner.requests.filter(request => request.pathname === '/rest/v1/guides').length, 1);

  const downOwner = await route(ownerRoute, {
    pilot: true, cityIds: 'Q8646,Q1867', approvals: partial,
    snapshot: { id: trip, destinationId: otherDestination, title: 'Private title', days: [] },
  });
  const unavailableOwner = await downOwner.get(ownerPath);
  assert.equal(unavailableOwner.status, 200);
  assert.deepEqual(await unavailableOwner.json(), { ok: true, data: { status: 'unavailable', items: [] } });
  assert.equal(downOwner.requests.filter(request => request.pathname === '/rest/v1/guides').length, 0);
});

test('a pilot device request carrying an old actor is denied after an account change', async () => {
  const h = await route(publicRoute, { pilot: true, session: { id: outsider } });
  const response = await h.get(devicePath, trip, { 'X-Kinnso-Intent-Actor': owner });
  assert.equal(response.status, 401);
  assert.equal(h.calls.length, 0);
  assert.equal(h.requests.length, 0);
});

test('pilot device matching requires a current member and exact current city mapping', async () => {
  const path = publicPath + '?destinationId=' + destination + '&cityId=Q8646';
  const anonymous = await route(publicRoute, { pilot: true, session: { anonymous: true } });
  const anonymousResponse = await anonymous.get(path);
  assert.equal(anonymousResponse.status, 401);
  assert.equal(anonymousResponse.headers.get('cache-control'), 'private, no-store');
  assert.equal(anonymousResponse.headers.get('vary'), 'Cookie');
  assert.equal(anonymous.requests.length, 0);

  const nonparticipant = await route(publicRoute, { pilot: true, member: false });
  const denied = await nonparticipant.get(path);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('cache-control'), 'private, no-store');
  assert.equal(denied.headers.get('vary'), 'Cookie');
  assert.equal(nonparticipant.requests.length, 0);
  assert.equal(nonparticipant.calls.find(call => call.name === 'can_use_kinnso_traveller_pilot').args.p_run_id, runId);

  const active = await route(publicRoute, { pilot: true });
  const allowed = await active.get(path);
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers.get('cache-control'), 'private, no-store');
  assert.equal(allowed.headers.get('vary'), 'Cookie');
  assert.equal((await allowed.json()).data.status, 'ready');
  const approvalReads = active.requests.filter(request => request.pathname.endsWith('/kinnso_trip_destination_approvals'));
  assert.equal(approvalReads.length, 1);
  assert.equal(approvalReads[0].searchParams.get('city_qid'), 'eq.Q8646');
  const guideReadsBeforeRevoke = active.requests.filter(request => request.pathname === '/rest/v1/guides').length;
  active.revoke();
  const removed = await active.get(path);
  assert.equal(removed.status, 403);
  assert.equal(active.requests.filter(request => request.pathname === '/rest/v1/guides').length, guideReadsBeforeRevoke);
  assert.equal(JSON.stringify(await removed.json()).includes(guide), false);

  for (const [options, query] of [
    [{ pilot: true, approvals: [{ destination_id: otherDestination }] }, '?destinationId=' + destination + '&cityId=Q8646'],
    [{ pilot: true }, '?destinationId=' + destination + '&cityId=Q1867'],
    [{ pilot: true }, '?destinationId=' + otherDestination + '&cityId=Q8646'],
  ]) {
    const h = await route(publicRoute, options);
    const response = await h.get(publicPath + query);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { status: 'unavailable', items: [] });
    assert.equal(h.requests.filter(request => request.pathname === '/rest/v1/guides').length, 0);
  }

  const malformed = await route(publicRoute, { pilot: true });
  assert.equal((await malformed.get(publicPath + '?destinationId=' + destination + '&cityId=Q0')).status, 400);
  assert.equal(malformed.requests.length, 0);
});

test('pilot account matching keeps the owner check before membership and current destination checks', async () => {
  const anonymous = await route(ownerRoute, { pilot: true, session: { anonymous: true } });
  const anonymousResponse = await anonymous.get(ownerPath);
  assert.equal(anonymousResponse.status, 401);
  assert.equal(anonymousResponse.headers.get('cache-control'), 'private, no-store');
  assert.equal(anonymousResponse.headers.get('vary'), 'Cookie');
  assert.equal(anonymous.calls.length, 0);
  assert.equal(anonymous.requests.length, 0);

  const nonparticipant = await route(ownerRoute, { pilot: true, member: false });
  const denied = await nonparticipant.get(ownerPath);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('cache-control'), 'private, no-store');
  assert.equal(denied.headers.get('vary'), 'Cookie');
  assert.deepEqual(nonparticipant.calls.map(call => call.name),
    ['kinnso_actor', 'get_trip_snapshot', 'can_use_kinnso_traveller_pilot']);
  assert.equal(nonparticipant.requests.length, 0);

  const wrongOwner = await route(ownerRoute, { pilot: true, wrongOwner: true });
  const wrong = await wrongOwner.get(ownerPath);
  assert.equal(wrong.status, 404);
  assert.ok(!wrongOwner.calls.some(call => call.name === 'can_use_kinnso_traveller_pilot'));
  assert.equal(wrongOwner.requests.length, 0);

  const active = await route(ownerRoute, { pilot: true });
  const allowed = await active.get(ownerPath + '?destinationId=' + otherDestination + '&cityId=Q1867');
  assert.equal(allowed.status, 200);
  assert.equal((await allowed.json()).data.status, 'ready');
  assert.deepEqual(active.requests
    .filter(request => request.pathname.endsWith('/kinnso_trip_destination_approvals'))
    .map(request => request.searchParams.get('city_qid')), ['eq.Q8646']);
  assert.equal(active.requests.filter(request => request.pathname === '/rest/v1/guides').length, 1);
  active.revoke();
  const removed = await active.get(ownerPath);
  assert.equal(removed.status, 403);
  assert.equal(active.requests.filter(request => request.pathname === '/rest/v1/guides').length, 1);
  assert.equal(JSON.stringify(await removed.json()).includes(guide), false);

  for (const options of [
    { pilot: true, snapshot: { id: trip, destinationId: otherDestination } },
    { pilot: true, snapshot: { id: trip, destinationId: null } },
    { pilot: true, approvals: [{ destination_id: otherDestination }] },
  ]) {
    const h = await route(ownerRoute, options);
    const response = await h.get(ownerPath);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).data, { status: 'unavailable', items: [] });
    assert.equal(h.requests.filter(request => request.pathname === '/rest/v1/guides').length, 0);
  }
});

test('two concurrent sessions never share a member-only shelf response', async () => {
  const memberSession = { id: owner, member: true };
  const outsiderSession = { id: outsider, member: false };
  for (const [buildRoute, path] of [
    [publicRoute, publicPath + '?destinationId=' + destination + '&cityId=Q8646'],
    [ownerRoute, ownerPath],
  ]) {
    for (const order of [[memberSession, outsiderSession], [outsiderSession, memberSession]]) {
      const h = await route(buildRoute, { pilot: true, sessions: order });
      const [first, second] = await Promise.all([h.get(path), h.get(path)]);
      const memberResponse = order[0].member ? first : second;
      const outsiderResponse = order[0].member ? second : first;
      assert.equal(memberResponse.status, 200);
      assert.equal(outsiderResponse.status, 403);
      for (const response of [memberResponse, outsiderResponse]) {
        assert.equal(response.headers.get('cache-control'), 'private, no-store');
        assert.equal(response.headers.get('vary'), 'Cookie');
      }
      assert.equal((await memberResponse.json()).data.status, 'ready');
      assert.equal(JSON.stringify(await outsiderResponse.json()).includes(guide), false);
      assert.equal(h.requests.filter(request => request.pathname === '/rest/v1/guides').length, 1);
    }
  }
});

test('an ordinary direct import succeeds without granting either shelf to a nonparticipant', async () => {
  const requestId = '12121212-1212-4212-8212-121212121212';
  const tripIntent = { planSource: 'answer', cityId: 'Q8646', topic: 'star-ferry-piers', locale: 'zh-HK', destinationId: destination };
  const payload = {
    title: 'Imported trip', timezone: 'Asia/Hong_Kong', startDate: null, pendingPhotos: [], tripIntent,
    days: [{ offset: 0, title: 'Day 1', stops: [{ title: 'Central', travellerNote: '', startMinuteOfDay: null, durationMinutes: null }] }],
  };
  const importer = await route(importRoute, { pilot: true, member: false });
  const imported = await importer.post('/api/trips/import', { requestId, sourceId: 'local:guest:imported', payload });
  assert.equal(imported.status, 200);
  assert.equal((await imported.json()).ok, true);
  assert.equal(importer.timedCalls.length, 1);
  assert.equal(importer.timedCalls[0][0], 'import_local_trip');
  assert.deepEqual(JSON.parse(JSON.stringify(importer.timedCalls[0][1].p_payload.destinationSelection)), { cityId: 'Q8646' });
  assert.ok(!importer.calls.some(call => call.name === 'can_use_kinnso_traveller_pilot'));

  const account = await route(ownerRoute, { pilot: true, member: false });
  const accountShelf = await account.get(ownerPath);
  assert.equal(accountShelf.status, 403);
  assert.equal(account.requests.filter(request => request.pathname === '/rest/v1/guides').length, 0);

  const device = await route(publicRoute, { pilot: true, member: false });
  const deviceShelf = await device.get(publicPath + '?destinationId=' + destination + '&cityId=Q8646');
  assert.equal(deviceShelf.status, 403);
  assert.equal(device.requests.filter(request => request.pathname === '/rest/v1/guides').length, 0);
});

const body = {destinationId: destination, cityId: 'Q8646', placeIds: [otherDestination]};

test('public POST and owner snapshot send only normalized saved IDs to the exact RPC', async () => {
  for (const build of [publicRoute, ownerRoute]) {
    const h = await route(build, {env: publicEnv, snapshot: {
      id: trip, destinationId: destination, days: [{stops: [{placeId: otherDestination, travellerNote: 'private'}]}],
    }});
    const response = build === ownerRoute ? await h.get(ownerPath + '?placeIds=' + outsider)
      : await h.post(publicPath, {...body, placeIds: [otherDestination.toUpperCase(), otherDestination]});
    assert.deepEqual(h.matches, [{p_place_ids: [otherDestination], p_limit: 25}]);
    assert.deepEqual((await response.json()).data.items[0].match, {kind: 'saved_places', matchedPlaceIds: [otherDestination]});
  }
});

test('public POST rejects extra, missing, invalid and oversized inputs before mapping', async () => {
  const h = await route(publicRoute, {env: publicEnv});
  for (const patch of [{notes: 'private'}, {cityId: undefined}, {destinationId: null}, {cityId: 'Q0'},
    {placeIds: undefined}, {placeIds: ['bad']}, {placeIds: Array(201).fill(guide)}, {title: 'x'.repeat(300000)}]) {
    assert.equal((await h.post(publicPath, {...body, ...patch})).status, 400);
  }
  assert.equal(h.requests.length, 0);
});

test('POST keeps access and mapping checks ahead of exact and destination reads', async () => {
  for (const [options, status] of [
    [{}, 403], [{pilot: true, anonymous: true}, 401], [{pilot: true, member: false}, 403],
    [{pilot: true, approvals: []}, 403], [{pilot: true, approvals: [{destination_id: otherDestination}]}, 200],
    [{env: publicEnv, approvals: []}, 200], [{env: publicEnv, disabled: true}, 200],
    [{pilot: true, approvals: () => new Response(null, {status: 503})}, 200],
  ]) {
    const h = await route(publicRoute, options);
    const response = await h.post(publicPath, body);
    assert.equal(response.status, status);
    if (status === 200) assert.deepEqual((await response.json()).data, {status: 'unavailable', items: []});
    assert.ok(h.requests.every(url => url.pathname.endsWith('/kinnso_trip_destination_approvals')));
  }
  const h = await route(publicRoute, {pilot: true, unavailable: true});
  assert.deepEqual((await (await h.post(publicPath, body)).json()).data, {status: 'unavailable', items: []});
  assert.equal(h.matches.length, 1);
});
