import test from 'node:test';
import assert from 'node:assert/strict';
import { readExactPublicGuides } from '../lib/seo/exact-guide-matches.ts';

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
const placeA = id(50);
const placeB = id(51);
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
    if (row.missing) return Response.json({message: 'guide_not_found'}, {status: 404});
    if (row.summaryOnly) return Response.json({
      kind: 'summary', id: key, title: row.title, summary: row.summary, destinationId: row.destination_id,
    });
    return Response.json({
      kind: 'itinerary', id: key, title: row.currentTitle ?? row.title, destinationId: row.destination_id,
      version: row.currentVersion ?? row.version, publishedAt: row.currentPublishedAt ?? row.published_at,
      creator: {id: row.currentCreatorId ?? author, name: 'Author', handle: 'currentHandle' in row ? row.currentHandle : row.creator_handle},
      days: [{id: 'day', offset: 0, title: 'Day', stops: (row.currentPlaces ?? row.matched_place_ids)
        .map((placeId, position) => ({
          id: String(position), title: 'Stop', description: '', position, placeId,
          source: null, startMinuteOfDay: null, durationMinutes: null,
        }))}],
    });
  };
  return {calls, bodies, currentReads, fetch};
}

test('canonical saved Places use one anonymous ranking read without traveller matching enabled', async () => {
  const db = backend([guide(8, {matched_place_ids: [placeB]}), guide(1)]);
  const result = await readExactPublicGuides([placeB, placeA, placeA], env, db.fetch, {limit: 1, now});
  assert.deepEqual(db.bodies, [{p_place_ids: [placeA, placeB], p_limit: 25}]);
  assert.deepEqual(result, {
    status: 'ready', confirmedEmpty: false, fallbackAllowed: true, reservedIds: new Set([id(8), id(1)]),
    items: [{
      id: id(8), title: 'A weekend walk', city: 'Hong Kong', summary: 'Public summary',
      coverUrl: null, savesCount: 4, creatorHandle: 'weekend-walks',
      match: {kind: 'saved_places', matchedPlaceIds: [placeB]},
    }],
  });
  assert.deepEqual(db.currentReads, [id(8)]);
});

test('every ranked ID is reserved before validation even after the item limit', async () => {
  const db = backend([guide(1), guide(99, {title: ''}), guide(2)]);
  assert.deepEqual((await readExactPublicGuides(saved, env, db.fetch, {limit: 1})).items.map(i => i.id), [id(1)]);
  assert.ok((await readExactPublicGuides(saved, env, db.fetch, {
    limit: 1,
    now: new Date('2026-12-20T00:00:00Z'),
  })).reservedIds.has(id(99)));
  const result = await readExactPublicGuides(saved, env, db.fetch, {limit: 1, now});
  assert.equal(result.status, 'partial');
  assert.equal(result.fallbackAllowed, true);
  assert.deepEqual(result.reservedIds, new Set([id(1), id(99), id(2)]));
});

test('default limit returns three distinct matches in ranked order', async () => {
  const db = backend([guide(4), guide(4), guide(3), guide(2), guide(1)]);
  const result = await readExactPublicGuides(saved, env, db.fetch, {now});
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), [id(4), id(3), id(2)]);
  assert.deepEqual(db.currentReads, [id(4), id(3), id(2)]);
});

test('zero ranked rows and empty or invalid Place lists are empty', async () => {
  const db = backend([]);
  const empty = {status: 'empty', confirmedEmpty: true, items: [], reservedIds: new Set(), fallbackAllowed: true};
  assert.deepEqual(await readExactPublicGuides(saved, env, db.fetch, {now}), empty);
  assert.equal(db.calls.length, 1);
  for (const ids of [[], ['invalid'], [placeA, null]]) {
    assert.deepEqual(await readExactPublicGuides(ids, env, db.fetch, {now}), {...empty, confirmedEmpty: false});
  }
  assert.equal(db.calls.length, 1);
});

test('malformed ranking rows produce partial with survivors and unavailable with fallback allowed otherwise', async () => {
  const cases = [
    ['non-row', 'not a row'],
    ['invalid version', guide(10, {version: 1.5})],
    ['unrequested overlap', guide(10, {matched_place_ids: [id(99)]})],
    ['empty overlap', guide(10, {matched_place_ids: []})],
    ['invalid handle', guide(10, {creator_handle: 'bad handle'})],
    ['missing handle', guide(10, {creator_handle: null})],
    ['changed current Places', guide(10, {currentPlaces: [placeA]})],
    ['expanded new version', guide(10, {version: 1, currentVersion: 2, matched_place_ids: [placeA], currentPlaces: saved})],
    ['future new version', guide(10, {currentVersion: 2, currentPublishedAt: '2026-12-21T00:00:00Z'})],
    ['withdrawn current guide', guide(10, {missing: true})],
    ['summary current guide', guide(10, {summaryOnly: true})],
  ];
  for (const [name, row] of cases) {
    const db = backend([row, guide(1)]);
    const result = await readExactPublicGuides(saved, env, db.fetch, {now});
    assert.equal(result.status, 'partial', name);
    assert.deepEqual(result.items.map(item => item.id), [id(1)], name);
    assert.equal(result.fallbackAllowed, true, name);
    const malformed = await readExactPublicGuides(saved, env, backend([row]).fetch, {now});
    assert.deepEqual(malformed, {
      status: 'unavailable', confirmedEmpty: false, items: [], reservedIds: new Set(row?.id ? [row.id] : []), fallbackAllowed: true,
    }, name);
  }
});

for (const [name, handle] of [
  ['null', null],
  ['omitted', undefined],
  ['empty', ''],
  ['invalid characters', 'bad handle'],
  ['overlong', 'a'.repeat(81)],
]) {
  test('rejects current creator handle (' + name + ') even when the ranked handle is valid', async () => {
    const row = guide(10, {currentHandle: handle});
    const db = backend([row]);
    assert.deepEqual(await readExactPublicGuides(saved, env, db.fetch, {now}), {
      status: 'unavailable', confirmedEmpty: false, items: [], reservedIds: new Set([id(10)]), fallbackAllowed: true,
    });
    assert.deepEqual(db.currentReads, [id(10)]);

    const withSurvivor = await readExactPublicGuides(saved, env, backend([row, guide(1)]).fetch, {now});
    assert.equal(withSurvivor.status, 'partial');
    assert.equal(withSurvivor.fallbackAllowed, true);
    assert.deepEqual(withSurvivor.items.map(item => item.id), [id(1)]);
    assert.deepEqual(withSurvivor.reservedIds, new Set([id(10), id(1)]));
  });
}

for (const [name, patch] of [
  ['empty creator ID', {currentCreatorId: ''}],
  ['invalid creator ID', {currentCreatorId: 'invalid'}],
  ['different creator', {currentCreatorId: id(42)}],
  ['pilot creator', {currentHandle: 'Pilot-Dadaocheng'}],
  ['overlong current title', {currentTitle: 'a'.repeat(501)}],
  ['demo title', {currentTitle: 'Synthetic network demo route'}],
  ['pilot title', {currentTitle: 'Synthetic pilot route'}],
  ['same-version expansion', {matched_place_ids: [placeA], currentPlaces: saved}],
  ['unknown status', {status: 'withdrawn'}],
  ['version above PostgreSQL integer range', {version: 2147483648}],
]) {
  test(name + ' is malformed and reserved, with traveller fallback still allowed', async () => {
    const row = guide(1, patch);
    const only = await readExactPublicGuides(saved, env, backend([row]).fetch, {now});
    assert.equal(only.status, 'unavailable');
    assert.equal(only.fallbackAllowed, true);
    assert.deepEqual(only.reservedIds, new Set([id(1)]));
    assert.deepEqual(only.items, []);
    const db = backend([row, guide(2, {matched_place_ids: [placeB]})]);
    const result = await readExactPublicGuides(saved, env, db.fetch, {now});
    assert.equal(result.status, 'partial');
    assert.equal(result.fallbackAllowed, true);
    assert.deepEqual(result.items.map(item => item.id), [id(2)]);
    assert.deepEqual(result.reservedIds, new Set([id(1), id(2)]));
  });
}

test('current title and attribution replace ranked fields for the same creator', async () => {
  const db = backend([guide(1, {
    currentCreatorId: author.toUpperCase(), currentHandle: 'weekend-walks.v2', currentTitle: 'Morning walk',
  })]);
  const result = await readExactPublicGuides(saved, env, db.fetch, {now});
  assert.equal(result.status, 'ready');
  assert.equal(result.items[0].title, 'Morning walk');
  assert.equal(result.items[0].creatorHandle, 'weekend-walks.v2');
});

test('unrelated and repeated stops do not change the reviewed intersection', async () => {
  const db = backend([guide(1, {
    matched_place_ids: [placeA], currentPlaces: [id(99), placeA, placeA, null], version: 2147483647,
  })]);
  const result = await readExactPublicGuides(saved, env, db.fetch, {now});
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), [id(1)]);
});

test('ineligible ranked guides and future current publications never become exact matches', async () => {
  const db = backend([
    guide(1, {status: 'draft'}),
    guide(3, {synthetic: true}), guide(4, {creator_handle: 'pilot-dadaocheng'}),
    guide(5, {trip_match_visible: false}), guide(6, {published_at: '2026-12-21T00:00:00Z'}),
    guide(7, {currentPublishedAt: '2026-12-21T00:00:00Z'}),
  ]);
  const result = await readExactPublicGuides(saved, env, db.fetch, {now});
  assert.equal(result.status, 'empty');
  assert.equal(result.fallbackAllowed, true);
  assert.deepEqual(result.items, []);
  assert.deepEqual(db.currentReads, [id(7)]);
});

test('traveller reads still skip future publications before checking stop overlap', async () => {
  const db = backend([guide(1, {currentPublishedAt: '2026-12-21T00:00:00Z', currentPlaces: []}), guide(2)]);
  const result = await readExactPublicGuides(saved, env, db.fetch, {now});
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), [id(2)]);
});

test('inactive and private-profile creators cannot supply matches', async () => {
  for (const creator of [
    {id: author, status: 'inactive', public_profile: {}},
    {id: author, status: 'active', public_profile: null},
  ]) {
    const db = backend([guide(1)], [creator]);
    assert.deepEqual(await readExactPublicGuides(saved, env, db.fetch, {now}), {
      status: 'empty', confirmedEmpty: true, items: [], reservedIds: new Set([id(1)]), fallbackAllowed: true,
    });
    assert.deepEqual(db.currentReads, []);
  }
});

for (const count of [24, 25]) {
  test(count + ' ineligible ranked guides leave traveller fallback open but only a short page confirms absence', async () => {
    const rows = Array.from({length: count}, (_, i) => guide(i + 1));
    const db = backend(rows, []);
    const result = await readExactPublicGuides(saved, env, db.fetch, {now});
    assert.equal(result.status, 'empty');
    assert.equal(result.confirmedEmpty, count === 24);
    assert.equal(result.fallbackAllowed, true);
    assert.equal(result.reservedIds.size, count);
    assert.deepEqual(db.currentReads, []);
  });
}

test('strict reads stop before creator lookup on malformed ranking data', async () => {
  const db = backend([guide(1, {status: 'unknown'}), guide(2)]);
  const result = await readExactPublicGuides(saved, env, db.fetch, {limit: 1, strict: true, now});
  assert.equal(result.status, 'unavailable');
  assert.equal(db.calls.length, 1);
});

test('RPC outage and invalid envelopes disallow fallback', async () => {
  for (const rows of [
    new Response(null, {status: 503}), {items: []},
    Array.from({length: 26}, (_, index) => guide(index + 1)),
  ]) {
    const db = backend(rows);
    const result = await readExactPublicGuides(saved, env, db.fetch, {now});
    assert.equal(result.status, 'unavailable');
    assert.deepEqual(result.items, []);
    assert.equal(result.fallbackAllowed, false);
    assert.equal(db.calls.length, 1);
  }
  const result = await readExactPublicGuides(saved, env, () => { throw new Error('offline'); }, {now});
  assert.equal(result.status, 'unavailable');
  assert.equal(result.fallbackAllowed, false);
});

test('creator lookup outage or unconfigured backend disallows fallback', async () => {
  const db = backend([guide(1)], new Response(null, {status: 503}));
  assert.deepEqual(await readExactPublicGuides(saved, env, db.fetch, {now}), {
    status: 'unavailable', confirmedEmpty: false, items: [], reservedIds: new Set([id(1)]), fallbackAllowed: false,
  });
  const noBackend = backend([]);
  assert.deepEqual(await readExactPublicGuides(saved, {}, noBackend.fetch, {now}), {
    status: 'unavailable', confirmedEmpty: false, items: [], reservedIds: new Set(), fallbackAllowed: false,
  });
  assert.equal(noBackend.calls.length, 0);
});

test('invalid limits and invalid clocks disallow fallback without reading', async () => {
  const db = backend([]);
  for (const options of [
    {limit: 2, strict: true}, {strict: 'true'},
    {limit: 0}, {limit: -1}, {limit: 4}, {limit: 1.5}, {limit: NaN}, {limit: '1'}, {limit: null},
    {now: new Date(NaN)}, {now: '2026-12-20'},
  ]) {
    assert.deepEqual(await readExactPublicGuides(saved, env, db.fetch, options), {
      status: 'unavailable', confirmedEmpty: false, items: [], reservedIds: new Set(), fallbackAllowed: false,
    });
  }
  assert.equal(db.calls.length, 0);
});
