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
const ownerPath = '/api/trips/' + trip + '/matched-guides';
const publicPath = '/api/public-guides/matched';

function bundle(path) {
  return build({
    entryPoints: [fileURLToPath(new URL('../app/api/' + path + '/route.ts', import.meta.url))],
    bundle: true, write: false, format: 'cjs', platform: 'node',
    plugins: [{
      name: 'session-and-observation-ports',
      setup(builder) {
        builder.onResolve({ filter: /supabase\/server$/ }, () => ({ path: 'session', namespace: 'ports' }));
        builder.onResolve({ filter: /telemetry\/server$/ }, () => ({ path: 'observe', namespace: 'ports' }));
        builder.onLoad({ filter: /.*/, namespace: 'ports' }, ({ path }) => ({
          loader: 'js', contents: path === 'session'
            ? 'export const serverClient = () => globalThis.openSession();'
            : 'export const observeRequest = () => {};',
        }));
      },
    }],
  });
}

const ownerRoute = () => bundle('trips/[id]/matched-guides');
const publicRoute = () => bundle('public-guides/matched');

async function route(bundleRoute, options = {}) {
  const compiled = await bundleRoute();
  const rpcCalls = [];
  const requests = [];
  let sessions = 0;
  const client = {
    auth: { getUser: async () => ({ data: { user: options.anonymous ? null : { id: owner } }, error: null }) },
    rpc: async (name, args) => {
      rpcCalls.push([name, args?.p_trip_id]);
      if (name === 'kinnso_actor') return { data: { id: owner }, error: null };
      assert.equal(name, 'get_trip_snapshot');
      if (options.rpcError) return { data: null, error: options.rpcError };
      return {
        data: options.snapshot ?? { id: trip, destinationId: destination, title: 'Private title', days: [] },
        error: null,
      };
    },
  };
  const fetch = async (url, init) => {
    assert.equal(init.headers.Authorization, undefined);
    requests.push(new URL(url));
    if (url.pathname.endsWith('/kinnso_guide')) return Response.json({kind:'summary',id:guide,title:'Public guide',summary:'',destinationId:destination});
    if (url.pathname.endsWith('/kinnso_trip_destination_approvals')) {
      assert.equal(url.searchParams.get('city_qid'),'eq.Q8646');
      return Response.json(options.approvals ?? [{destination_id:destination}]);
    }
    if (url.pathname === '/rest/v1/creators') return Response.json([{ id: owner }]);
    assert.equal(url.pathname, '/rest/v1/guides');
    if (options.unavailable) return new Response(null, { status: 503 });
    return Response.json([{
      id: guide, destination_id: destination, creator_id: owner, creator_handle: 'weekend-walks',
      title: 'Public guide', summary: '', city: 'Hong Kong', cover_url: null, saves_count: 0,
      status: 'published', published_at: '2025-01-01T00:00:00Z', synthetic: false,
      trip_match_visible: true, creator_email: 'private',
    }]);
  };
  const module = { exports: {} };
  runInContext(compiled.outputFiles[0].text, createContext({
    module, exports: module.exports, Request, Response, URL, URLSearchParams, Buffer, TextDecoder,
    AbortSignal, crypto, performance, fetch, openSession: () => { sessions++; return client; },
    process: { env: {
      KINNSO_ENVIRONMENT: 'local', KINNSO_SUPABASE_URL: origin,
      KINNSO_APPROVED_SUPABASE_ORIGIN: origin, KINNSO_LEGACY_AUTH_ORIGIN: origin,
      KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture', KINNSO_ENABLED_CAPABILITIES: 'trips',
      KINNSO_TRIP_GUIDE_MATCHING_ENABLED: options.disabled ? 'false' : 'true',
    } },
  }));
  return {
    get: (path, id = trip) => module.exports.GET(new Request(origin + path), { params: Promise.resolve({ id }) }),
    rpcCalls, requests, sessions: () => sessions,
  };
}

test('the account endpoint matches the owner snapshot destination even if the caller sends a different one', async () => {
  const h = await route(ownerRoute);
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
    const h = await route(ownerRoute, options);
    assert.equal((await h.get(ownerPath, id)).status, status);
    assert.equal(h.requests.length, 0);
  }
});

test('an unlinked account trip cannot use its title or a supplied city to match guides', async () => {
  const h = await route(ownerRoute, { snapshot: { id: trip, destinationId: null, title: 'Hong Kong' } });
  const response = await h.get(ownerPath + '?destinationId=' + destination + '&cityLabel=Hong+Kong');
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, { status: 'empty', items: [] });
  assert.equal(h.requests.length, 0);
});

test('a malformed or mismatched owner snapshot cannot select a destination', async () => {
  for (const snapshot of [{ id: guide, destinationId: destination }, { id: trip, destinationId: 'Q8646' }]) {
    const h = await route(ownerRoute, { snapshot });
    const response = await h.get(ownerPath);
    assert.equal(response.status, 503);
    assert.equal(h.requests.length, 0);
  }
});

test('the device endpoint confirms the public city mapping before reading cards', async () => {
  const h = await route(publicRoute, { anonymous: true });
  const response = await h.get(publicPath + '?destinationId=' + destination + '&cityId=Q8646');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), {
    ok: true,
    data: { status: 'ready', items: [{
      id: guide, title: 'Public guide', summary: '', city: 'Hong Kong', coverUrl: null,
      creatorHandle: 'weekend-walks', savesCount: 0,
    }] },
  });
  assert.equal(h.sessions(), 0);
  assert.equal(h.requests[0].searchParams.get('city_qid'),'eq.Q8646');
  assert.equal(h.requests[1].searchParams.get('destination_id'), 'eq.' + destination);
  assert.equal(h.requests[1].searchParams.has('trip_match_city'), false);
});

test('the public endpoint rejects ambiguous, missing and invalid inputs without reading guides', async () => {
  const h = await route(publicRoute);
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
  for (const [buildRoute, path] of [[ownerRoute, ownerPath], [publicRoute, publicPath + '?destinationId=' + destination + '&cityId=Q8646']]) {
    for (const options of [{ disabled: true }, { unavailable: true }]) {
      const h = await route(buildRoute, options);
      const response = await h.get(path);
      assert.deepEqual((await response.json()).data, { status: 'unavailable', items: [] });
      assert.equal(h.requests.length, options.disabled ? 0 : buildRoute===publicRoute ? 2 : 1);
    }
  }
});

test('consistent forged and revoked device destinations never reach recommendation reads', async()=>{
  for(const approvals of [[],[{destination_id:otherDestination}]]) {
    const h=await route(publicRoute,{approvals});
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
