import test from 'node:test';
import assert from 'node:assert/strict';
import { starterSupplyId, readStarterPublishedCoverage, publicGuideCoverageLookup } from '../lib/studio/starter-supply.server.ts';

const origin = 'http://127.0.0.1:49999';
const env = {
  KINNSO_ENVIRONMENT: 'local',
  KINNSO_SUPABASE_URL: origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
  KINNSO_LEGACY_AUTH_ORIGIN: origin,
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  KINNSO_TRIP_GUIDE_MATCHING_ENABLED: 'false',
};
const author = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const destination = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const id = n => String(n).padStart(8, '0') + '-1111-4111-8111-111111111111';
const placeA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const placeB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const saved = [placeA, placeB];
const now = new Date('2026-12-20T00:00:00Z');

function guide(n, patch = {}) {
  return {
    id: id(n), title: 'A weekend walk', city: 'Hong Kong', summary: 'Public summary',
    cover_url: null, saves_count: 4, creator_handle: 'weekend-walks', creator_id: author,
    destination_id: destination, status: 'published', published_at: '2025-04-01T00:00:00Z',
    synthetic: false, trip_match_visible: true, version: 1, matched_place_ids: saved,
    ...patch,
  };
}

function backend(rows, creators = [
  {id: author, status: 'active', public_profile: {}},
]) {
  const calls = [];
  const bodies = [];
  const currentReads = [];
  const fetch = async (input, options) => {
    const url = new URL(input);
    calls.push(url);
    assert.equal(url.origin, origin);
    assert.equal(options.headers.apikey, env.KINNSO_SUPABASE_PUBLISHABLE_KEY);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.cache, 'no-store');
    if (url.pathname === '/rest/v1/rpc/kinnso_trip_guides_by_places') {
      assert.equal(options.method, 'POST');
      bodies.push(JSON.parse(options.body));
      return rows instanceof Response ? rows : Response.json(rows);
    }
    if (url.pathname === '/rest/v1/creators') {
      assert.equal(options.method, 'GET');
      assert.equal(url.searchParams.get('status'), 'eq.active');
      assert.equal(url.searchParams.get('public_profile'), 'not.is.null');
      if (creators instanceof Response) return creators;
      return Response.json(creators.filter(creator => creator.status === 'active' && creator.public_profile !== null)
        .map(({id}) => ({id})));
    }
    assert.equal(url.pathname, '/rest/v1/rpc/kinnso_guide');
    assert.equal(options.method, 'POST');
    const {p_guide_id: key} = JSON.parse(options.body);
    currentReads.push(key);
    const row = rows.find(candidate => candidate?.id === key);
    if (row.failed) return Response.json({message: 'offline'}, {status: 503});
    if (row.missing) return Response.json({message: 'guide_not_found'}, {status: 404});
    if (row.summaryOnly) return Response.json({
      kind: 'summary', id: key, title: row.title, summary: row.summary, destinationId: row.destination_id,
    });
    return Response.json({
      kind: 'itinerary', id: key, title: row.title, destinationId: row.destination_id,
      version: row.currentVersion ?? row.version, publishedAt: row.currentPublishedAt ?? row.published_at,
      creator: {id: author, name: 'Author', handle: 'currentHandle' in row ? row.currentHandle : row.creator_handle},
      days: [{id: 'day', offset: 0, title: 'Day', stops: (row.currentPlaces ?? row.matched_place_ids)
        .map((placeId, position) => ({
          id: String(position), title: 'Stop', description: '', position, placeId,
          source: null, startMinuteOfDay: null, durationMinutes: null,
        }))}],
    });
  };
  return {calls, bodies, currentReads, fetch};
}

const unavailable = {status: 'unavailable'};
const uncovered = {status: 'uncovered', matchedStopCount: 0, totalStopCount: 2};
const publicGuide = {id: id(1), title: 'A weekend walk', creatorHandle: 'weekend-walks'};

const route = (key, locale, placeIds) => Object.freeze({key, locale, placeIds: Object.freeze(placeIds)});

test('shares canonical Place sets across languages and preserves route map order', async () => {
  const routes = Object.freeze([
    route('temple', 'zh-HK', [placeB, placeA, placeA]),
    route('invalid', 'en', [placeA, 'invalid']),
    route('distinct', 'en', [placeB]),
    route('temple', 'en', [placeA.toUpperCase(), placeB]),
    route('empty', 'en', []),
  ]);
  const calls = [];
  const pending = [];
  const reading = readStarterPublishedCoverage(routes, ids => {
    calls.push([...ids]);
    return new Promise(resolve => pending.push(resolve));
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(starterSupplyId('temple', 'zh-HK'), 'temple:zh-HK');
  assert.deepEqual(calls, [[placeA, placeB], [placeB]]);
  const single = {status: 'uncovered', matchedStopCount: 0, totalStopCount: 1};
  pending[1](single);
  pending[0](uncovered);
  const result = await reading;
  assert.deepEqual([...result], [
    ['temple:zh-HK', uncovered], ['invalid:en', unavailable], ['distinct:en', single],
    ['temple:en', uncovered], ['empty:en', unavailable],
  ]);
  assert.equal(result.get('temple:zh-HK'), result.get('temple:en'));
  assert.deepEqual(routes[0].placeIds, [placeB, placeA, placeA]);
});

test('runs at most four unique lookups at once and isolates a rejection to its shared set', async () => {
  const routes = Array.from({length: 7}, (_, index) => route('route-' + index, 'en', [id(index + 70)]));
  routes.push(route('alias', 'zh-HK', [id(71), id(71)]));
  const pending = [];
  let active = 0;
  let peak = 0;
  const success = {status: 'uncovered', matchedStopCount: 0, totalStopCount: 1};
  const reading = readStarterPublishedCoverage(routes, ids => new Promise((resolve, reject) => {
    active++;
    peak = Math.max(peak, active);
    pending.push({
      ids,
      complete: () => { active--; resolve(success); },
      fail: () => { active--; reject(new Error('offline')); },
    });
  }));
  const tick = () => new Promise(resolve => setImmediate(resolve));
  await tick();
  assert.equal(pending.length, 4);
  pending[1].fail();
  await tick();
  assert.equal(pending.length, 5);
  pending[0].complete();
  pending[2].complete();
  await tick();
  assert.equal(pending.length, 7);
  for (const lookup of pending.slice(3)) lookup.complete();

  const result = await reading;
  assert.equal(peak, 4);
  assert.deepEqual(pending.map(lookup => lookup.ids), routes.slice(0, 7).map(route => route.placeIds));
  assert.deepEqual([...result.values()], [success, unavailable, success, success, success, success, success, unavailable]);
});

test('invalid and empty route sets skip the exact lookup', async () => {
  const routes = [route('empty', 'en', []), route('invalid', 'en', [null]),
    route('oversized', 'en', Array(201).fill(placeA))];
  let calls = 0;
  const result = await readStarterPublishedCoverage(routes, () => {
    calls++;
    throw new Error('unexpected call');
  });
  assert.equal(calls, 0);
  assert.deepEqual([...result.values()], [unavailable, unavailable, unavailable]);
  assert.deepEqual([...await readStarterPublishedCoverage([], () => { throw new Error('unexpected call'); })], []);
});

test('public coverage uses one anonymous exact ranking read even with matching disabled', async () => {
  const db = backend([guide(1, {currentPlaces: [...saved, id(99)]}), guide(2)]);
  const lookup = publicGuideCoverageLookup(env, db.fetch, now);
  assert.deepEqual(await lookup([placeB, placeA, placeA]), {
    status: 'covered', matchedStopCount: 2, totalStopCount: 2, guide: publicGuide,
  });
  assert.deepEqual(db.bodies, [{p_place_ids: [placeA, placeB], p_limit: 25}]);
  assert.deepEqual(db.currentReads, [id(1)]);
  assert.equal(db.calls.length, 3);
});

test('public coverage distinguishes partial coverage from a confirmed empty result', async () => {
  const db = backend([guide(1, {matched_place_ids: [placeB], currentPlaces: [placeB, id(99)]})]);
  assert.deepEqual(await publicGuideCoverageLookup(env, db.fetch, now)(saved), {
    status: 'partial', matchedStopCount: 1, totalStopCount: 2, guide: publicGuide,
  });
  assert.deepEqual(db.currentReads, [id(1)]);
  const empty = backend([]);
  assert.deepEqual(await publicGuideCoverageLookup(env, empty.fetch, now)(saved), uncovered);
  assert.deepEqual(empty.bodies, [{p_place_ids: saved, p_limit: 25}]);
  assert.deepEqual(empty.currentReads, []);
});

test('public coverage fails closed for outages, malformed results and failed current revalidation', async () => {
  for (const [name, rows, currentReads] of [
    ['RPC outage', new Response(null, {status: 503}), []],
    ['invalid envelope', {items: []}, []],
    ['malformed row', ['bad row'], []],
    ['malformed before survivor', ['bad row', guide(1)], []],
    ['unknown before weaker match', [guide(1, {status: 'unknown'}), guide(2, {matched_place_ids: [placeA]})], []],
    ['out-of-range version', [guide(1, {version: 2147483648})], []],
    ['same-version expansion', [guide(1, {matched_place_ids: [placeA], currentPlaces: saved}), guide(2)], [id(1)]],
    ['racing version before survivor', [guide(1, {currentVersion: 2}), guide(2)], [id(1)]],
    ['mismatched version', [guide(1, {currentVersion: 2})], [id(1)]],
    ['missing ranked handle', [guide(1, {creator_handle: null})], []],
    ['missing current handle', [guide(1, {currentHandle: null})], [id(1)]],
    ['missing current guide', [guide(1, {missing: true})], [id(1)]],
    ['summary current guide', [guide(1, {summaryOnly: true})], [id(1)]],
    ['no longer matches', [guide(1, {currentPlaces: [placeA]})], [id(1)]],
  ]) {
    const db = backend(rows);
    assert.deepEqual(await publicGuideCoverageLookup(env, db.fetch, now)(saved), unavailable, name);
    assert.deepEqual(db.bodies, [{p_place_ids: saved, p_limit: 25}], name);
    assert.deepEqual(db.currentReads, currentReads, name);
  }
});

test('only a short ranking confirms no coverage after every creator becomes ineligible', async () => {
  for (const [count, expected] of [[24, uncovered], [25, unavailable]]) {
    const db = backend(Array.from({length: count}, (_, i) => guide(i + 1)), []);
    assert.deepEqual(await publicGuideCoverageLookup(env, db.fetch, now)(saved), expected);
    assert.deepEqual(db.currentReads, []);
  }
});

test('a current publication that moved into the future stops supply before a weaker match', async () => {
  const db = backend([guide(1, {currentPublishedAt: '2026-12-21T00:00:00Z'}), guide(2, {matched_place_ids: [placeB]})]);
  assert.deepEqual(await publicGuideCoverageLookup(env, db.fetch, now)(saved), unavailable);
  assert.deepEqual(db.currentReads, [id(1)]);
});

test('a failed current read stops supply after one request even with 25 candidates', async () => {
  const db = backend(Array.from({length: 25}, (_, i) => guide(i + 1, {failed: true})));
  assert.deepEqual(await publicGuideCoverageLookup(env, db.fetch, now)(saved), unavailable);
  assert.deepEqual(db.currentReads, [id(1)]);
});

test('public coverage respects the supplied clock and treats invalid routes as unavailable', async () => {
  const db = backend([guide(1, {published_at: '2026-12-21T00:00:00Z'})]);
  const lookup = publicGuideCoverageLookup(env, db.fetch, now);
  assert.deepEqual(await lookup(saved), uncovered);
  assert.deepEqual(await lookup([]), unavailable);
  assert.deepEqual(await lookup([placeA, 'invalid']), unavailable);
  assert.deepEqual(db.bodies, [{p_place_ids: saved, p_limit: 25}]);
});
