import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';

const bundled = await build({
  entryPoints: [fileURLToPath(new URL('../app/api/places/route.ts', import.meta.url))],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const {GET} = await import('data:text/javascript;base64,' +
  Buffer.from(bundled.outputFiles[0].text).toString('base64'));

const placeId = '005bf5f4-35a4-5a6a-b206-039042ceec2c';
const destinationId = '22222222-2222-4222-8222-222222222222';
const environment = {
  KINNSO_SITE_URL: 'https://journeys.example',
  KINNSO_SUPABASE_URL: 'https://backend.example',
  KINNSO_APPROVED_SUPABASE_ORIGIN: 'https://backend.example',
  KINNSO_LEGACY_AUTH_ORIGIN: 'https://backend.example',
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
};

function setEnvironment(t) {
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  Object.assign(process.env, environment);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('exact public Place confirmation returns the approved destination mapping from its identity', async t => {
  setEnvironment(t);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    requests.push(url);
    if (url.pathname === '/rest/v1/places') {
      return Response.json([{id: placeId, provider_place_id: 'wikidata:Q183536', status: 'active'}]);
    }
    if (url.pathname === '/rest/v1/kinnso_trip_destination_approvals') {
      assert.equal(url.searchParams.get('city_qid'), 'eq.Q1490');
      return Response.json([{destination_id: destinationId}]);
    }
    throw Error('unexpected backend read');
  });
  const response = await GET(new Request('https://journeys.example/api/places?locale=en&id=' + placeId));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.status, 'ready');
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].id, placeId);
  assert.equal(body.items[0].cityId, 'Q1490');
  assert.equal(body.items[0].destinationId, destinationId);
  assert.deepEqual(requests.map(url => url.pathname), [
    '/rest/v1/places',
    '/rest/v1/kinnso_trip_destination_approvals',
  ]);
});

test('an unapproved Place identity stays usable without inventing destination context', async t => {
  setEnvironment(t);
  t.mock.method(globalThis, 'fetch', async input => {
    const url = new URL(input);
    if (url.pathname === '/rest/v1/places') {
      return Response.json([{id: placeId, provider_place_id: 'wikidata:Q183536', status: 'active'}]);
    }
    if (url.pathname === '/rest/v1/kinnso_trip_destination_approvals') return Response.json([]);
    throw Error('unexpected backend read');
  });
  const response = await GET(new Request('https://journeys.example/api/places?locale=en&id=' + placeId));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items.length, 1);
  assert.equal(Object.hasOwn(body.items[0], 'destinationId'), false);
});
