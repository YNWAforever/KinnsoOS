import test from 'node:test';
import assert from 'node:assert/strict';
import { readTripGuideMatches } from '../lib/seo/trip-guide-matches.ts';

const origin = 'http://127.0.0.1:49999';
const env = {
  KINNSO_ENVIRONMENT: 'local',
  KINNSO_SUPABASE_URL: origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
  KINNSO_LEGACY_AUTH_ORIGIN: origin,
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  KINNSO_TRIP_GUIDE_MATCHING_ENABLED: 'true',
};
const destination = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const elsewhere = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const author = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const inactive = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const orphan = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const id = n => String(n).padStart(8, '0') + '-1111-4111-8111-111111111111';

function guide(n, patch = {}) {
  return {
    id: id(n), title: 'A weekend walk', city: 'Hong Kong', summary: 'Public summary',
    cover_url: null, saves_count: 4, creator_handle: 'weekend-walks', creator_id: author,
    destination_id: destination, status: 'published', published_at: '2025-04-01T00:00:00Z',
    synthetic: false, trip_match_visible: true, ...patch,
  };
}

function backend(rows, creators = [{ id: author }], exact = []) {
  const calls = [];
  const bodies = [];
  const fetch = async (input, options) => {
    const url = new URL(input);
    calls.push(url);
    assert.equal(options.headers.apikey, env.KINNSO_SUPABASE_PUBLISHABLE_KEY);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.cache, 'no-store');
    if (url.pathname === '/rest/v1/rpc/kinnso_trip_guides_by_places') {
      assert.equal(options.method, 'POST');
      bodies.push(JSON.parse(options.body));
      return exact instanceof Response ? exact : Response.json(exact);
    }
    if (url.pathname === '/rest/v1/guides') {
      if (rows instanceof Response) return rows;
      return Response.json(typeof rows === 'function' ? rows(url.searchParams) : rows);
    }
    if (url.pathname === '/rest/v1/rpc/kinnso_guide') {
      const {p_guide_id:key}=JSON.parse(options.body);
      const row = Array.isArray(exact) && exact.find(item => item.id === key);
      if (row?.missing) return Response.json({ message: 'guide_not_found' }, { status: 404 });
      if (row && !row.summaryOnly) {
        const ids = row.currentPlaces ?? row.matched_place_ids;
        return Response.json({
          kind: 'itinerary', id: key, title: row.title, destinationId: row.destination_id,
          version: row.currentVersion ?? row.version ?? 1,
          publishedAt: row.currentPublishedAt ?? row.published_at,
          creator: {id: author, name: 'Author', handle: row.creator_handle},
          days: [{id: 'day', offset: 0, title: 'Day', stops: ids.map((placeId, position) => ({
            id: String(position), title: 'Stop', description: '', position, placeId,
            source: null, startMinuteOfDay: null, durationMinutes: null,
          }))}],
        });
      }
      return Response.json({kind:'summary',id:key,title:'A weekend walk',summary:'',destinationId:null});
    }
    assert.equal(url.pathname, '/rest/v1/creators');
    assert.equal(url.searchParams.get('status'), 'eq.active');
    assert.equal(url.searchParams.get('public_profile'), 'not.is.null');
    return creators instanceof Response ? creators : Response.json(creators);
  };
  return { calls, fetch, bodies };
}

test('exact UUID takes precedence over the city label and returns only exact guide rows', async () => {
  const db = backend([
    guide(1, { city: '香港', private_note: 'private', creator_email: 'private' }),
    guide(2, { destination_id: elsewhere }),
    guide(3, { destination_id: null }),
  ]);
  assert.deepEqual(await readTripGuideMatches(destination.toUpperCase(), 'Hong Kong', env, db.fetch), {
    status: 'ready',
    items: [{
      id: id(1), title: 'A weekend walk', summary: 'Public summary', city: '香港',
      coverUrl: null, creatorHandle: 'weekend-walks', savesCount: 4, match: {kind: 'destination', matchedPlaceIds: []},
    }],
  });
  const query = db.calls[0].searchParams;
  assert.equal(query.get('status'), 'eq.published');
  assert.deepEqual(query.getAll('destination_id'), ['eq.' + destination, 'not.is.null']);
  assert.equal(query.has('trip_match_city'), false);
});

test('city fallback uses one normalized exact query when the UUID is absent', async () => {
  const db = backend([
    guide(1, { city: ' Hong  Kong ', destination_id: null }),
    guide(2, { city: 'Hong Kong Island' }),
    guide(3, { city: 'Taipei' }),
  ]);
  const result = await readTripGuideMatches(null, ' ＨＯＮＧ   kong ', env, db.fetch);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), [id(1)]);
  const guideQueries = db.calls.filter(call => call.pathname === '/rest/v1/guides');
  assert.equal(guideQueries.length, 1);
  assert.equal(guideQueries[0].searchParams.get('trip_match_city'), 'eq.hong kong');
  assert.equal(guideQueries[0].searchParams.has('destination_id'), false);
});

test('an unmatched or invalid supplied destination UUID never falls back to its city', async () => {
  const db = backend([]);
  assert.deepEqual(await readTripGuideMatches(destination, 'Hong Kong', env, db.fetch), {
    status: 'empty', items: [],
  });
  assert.equal(db.calls.length, 1);
  assert.deepEqual(await readTripGuideMatches('Q8646', 'Hong Kong', env, db.fetch), {
    status: 'empty', items: [],
  });
  assert.equal(db.calls.length, 1);
});

test('limits the shelf to three distinct guides by publication timestamp then stable guide ID', async () => {
  const db = backend([
    guide(4), guide(4), guide(3), guide(1, { published_at: '2025-04-02T00:00:00Z' }),
    guide(2, { published_at: '2025-04-02T08:00:00+08:00' }),
    guide(5, { published_at: '2025-03-04T00:00:00Z' }),
  ]);
  const result = await readTripGuideMatches(destination, null, env, db.fetch);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), [id(1), id(2), id(3)]);
  assert.match(db.calls[0].searchParams.get('order'), /^published_at\.desc(?:\.nullslast)?,id\.asc$/);
});

test('excludes future, withdrawn, nonpublished, synthetic, demo, inactive and orphaned guides', async () => {
  const db = backend([
    guide(1),
    guide(2, { published_at: '2999-01-01T00:00:00Z' }),
    guide(3, { status: 'withdrawn' }),
    guide(4, { status: 'draft' }),
    guide(5, { synthetic: true }),
    guide(6, { creator_handle: 'pilot-dadaocheng' }),
    guide(7, { creator_id: inactive }),
    guide(8, { creator_id: orphan }),
    guide(9, { trip_match_visible: false }),
    guide(10, { title: '合成示範' }),
  ]);
  const result = await readTripGuideMatches(destination, null, env, db.fetch);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(item => item.id), [id(1)]);
  assert.equal(db.calls[0].searchParams.get('synthetic'), 'eq.false');
  assert.equal(db.calls[0].searchParams.get('trip_match_visible'), 'eq.true');
  assert.match(db.calls[0].searchParams.get('published_at'), /^lte\./);
});

test('malformed candidates produce a partial shelf when good cards survive and unavailable otherwise', async () => {
  const bad = [
    guide(2, { title: '' }),
    guide(3, { published_at: 'unparseable' }),
    guide(4, { creator_id: null }),
    'not a row',
  ];
  const result = await readTripGuideMatches(destination, null, env, backend([...bad, guide(1)]).fetch);
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.items.map(item => item.id), [id(1)]);
  assert.deepEqual(await readTripGuideMatches(destination, null, env, backend(bad).fetch), {
    status: 'unavailable', items: [],
  });
});

test('guide and creator transport or schema failures are unavailable', async () => {
  for (const db of [
    backend(new Response(null, { status: 503 })),
    backend({ items: [] }),
    backend([guide(1)], new Response(null, { status: 503 })),
    backend([guide(1)], [{ id: inactive }]),
  ]) {
    assert.deepEqual(await readTripGuideMatches(destination, null, env, db.fetch), {
      status: 'unavailable', items: [],
    });
  }
});

test('newer guides from ineligible creators cannot hide an eligible guide past the candidate limit', async () => {
  const rows = Array.from({ length: 25 }, (_, index) => guide(index + 1, {
    creator_id: index % 2 ? inactive : orphan,
  }));
  rows.push(guide(26, { published_at: '2025-03-01T00:00:00Z' }));
  const db = backend(query => {
    const innerJoin = query.get('select').endsWith(',creators!inner()');
    let eligible = rows;
    if (innerJoin && query.get('creators.status') === 'eq.active') {
      eligible = eligible.filter(row => row.creator_id !== inactive);
    }
    if (innerJoin && query.get('creators.public_profile') === 'not.is.null') {
      eligible = eligible.filter(row => row.creator_id !== orphan);
    }
    return eligible.slice(0, Number(query.get('limit')));
  });

  const shelf = await readTripGuideMatches(destination, null, env, db.fetch);
  assert.equal(shelf.status, 'ready');
  assert.deepEqual(shelf.items.map(item => item.id), [id(26)]);
});

test('a full candidate page whose creators have since become ineligible returns empty', async () => {
  const rows = Array.from({ length: 25 }, (_, index) => guide(index + 1, { creator_id: inactive }));
  const db = backend(rows, []);
  const shelf = await readTripGuideMatches(destination, null, env, db.fetch);
  assert.deepEqual(shelf, { status: 'empty', items: [] });
});

test('matching has its own disabled-by-default flag', async () => {
  const db = backend([guide(1)]);
  assert.deepEqual(await readTripGuideMatches(destination, null, {
    ...env, KINNSO_TRIP_GUIDE_MATCHING_ENABLED: undefined, KINNSO_TRIP_INTENT_LOOP_ENABLED: 'true',
  }, db.fetch), { status: 'unavailable', items: [] });
  assert.equal(db.calls.length, 0);
});

test('the same public reader rejects malformed itineraries while valid matches survive',async()=>{
  const {readPublicGuide}=await import('../lib/seo/public-guide.ts');
  const db=backend([guide(1),guide(2),guide(3,{creator_handle:null})]);
  const transport=(url,options)=>url.pathname.endsWith('/kinnso_guide') && JSON.parse(options.body).p_guide_id===id(1)
    ? Response.json({kind:'itinerary',id:id(1),title:'Broken',destinationId:destination,content:{}})
    : db.fetch(url,options);
  await assert.rejects(readPublicGuide(id(1),env,transport),/guide_schema/);
  const shelf=await readTripGuideMatches(destination,null,env,transport);
  assert.deepEqual(shelf.items.map(item=>item.id),[id(2)]);
  assert.equal(shelf.status,'partial');
});

const saved = [id(50), id(51)];
const exactGuide = (n, ids = saved, patch = {}) =>
  guide(n, {destination_id: elsewhere, matched_place_ids: ids, version: 1, ...patch});
const match = db => readTripGuideMatches(destination, null, env, db.fetch, [...saved].reverse());

test('database order survives and exact cards precede distinct fallback cards', async () => {
  const db = backend([guide(9), guide(1), guide(2)], undefined, [exactGuide(9), exactGuide(3, [saved[0]])]);
  const result = await match(db);
  assert.deepEqual(db.bodies, [{p_place_ids: saved, p_limit: 25}]);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(({id, match}) => [id, match]), [
    [id(9), {kind: 'saved_places', matchedPlaceIds: saved}],
    [id(3), {kind: 'saved_places', matchedPlaceIds: [saved[0]]}],
    [id(1), {kind: 'destination', matchedPlaceIds: []}],
  ]);
});

test('three readable exact cards skip fallback', async () => {
  const db = backend([], undefined, [exactGuide(3), exactGuide(2), exactGuide(1)]);
  assert.deepEqual((await match(db)).items.map(item => item.id), [id(3), id(2), id(1)]);
  assert.ok(!db.calls.some(url => url.pathname.endsWith('/guides')));
});

test('exact outage stops reads and fallback outage preserves exact cards', async () => {
  const failure = () => new Response(null, {status: 503});
  const db = backend([guide(1)], undefined, failure());
  assert.deepEqual(await match(db), {status: 'unavailable', items: []});
  assert.equal(db.calls.length, 1);
  const partial = await match(backend(failure(), undefined, [exactGuide(2)]));
  assert.equal(partial.status, 'partial');
  assert.deepEqual(partial.items.map(item => item.id), [id(2)]);
});

test('invalid or unrelated overlap is rejected and valid survivors are partial', async () => {
  const result = await match(backend([], undefined, [
    exactGuide(1, ['bad']), exactGuide(2, [id(99)]), exactGuide(3, []),
    {...exactGuide(4), creator_id: inactive}, {...exactGuide(5), trip_match_visible: false},
    exactGuide(6, [...saved, saved[0]]),
  ]));
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.items.map(item => item.id), [id(6)]);
  assert.deepEqual(result.items[0].match.matchedPlaceIds, saved);
});

test('a changed itinerary or summary cannot confirm stale overlap', async () => {
  const result = await match(backend([guide(4)], undefined, [
    {...exactGuide(1), currentPlaces: [saved[0]]}, {...exactGuide(2), summaryOnly: true}, exactGuide(3),
  ]));
  assert.equal(result.status, 'partial');
  assert.deepEqual(result.items.map(item => item.id), [id(3), id(4)]);
});

test('a newly published version that expands overlap rejects the ranked exact match', async () => {
  const expanded = exactGuide(1, [saved[0]], {currentVersion: 2, currentPlaces: [saved[0], saved[1]]});
  const withFallback = await match(backend([guide(4)], undefined, [expanded]));
  assert.equal(withFallback.status, 'partial');
  assert.deepEqual(withFallback.items.map(({id, match}) => [id, match]), [
    [id(4), {kind: 'destination', matchedPlaceIds: []}],
  ]);
  assert.deepEqual(await match(backend([], undefined, [expanded])), {status: 'unavailable', items: []});
});

test('an intervening future-published version rejects an exact candidate before future filtering', async () => {
  const future = exactGuide(1, [saved[0]], {
    currentVersion: 2,
    currentPublishedAt: '2999-01-01T00:00:00Z',
    currentPlaces: [saved[0], saved[1]],
  });
  assert.deepEqual(await match(backend([], undefined, [future])), {
    status: 'unavailable', items: [],
  });
  const withFallback = await match(backend([guide(4)], undefined, [future]));
  assert.equal(withFallback.status, 'partial');
  assert.deepEqual(withFallback.items.map(({id, match}) => [id, match]), [
    [id(4), {kind: 'destination', matchedPlaceIds: []}],
  ]);
});

test('exact rows require a valid ranked version', async () => {
  for (const version of [undefined, null, 0, -1, 1.5, '1']) {
    const row = exactGuide(1);
    if (version === undefined) delete row.version;
    else row.version = version;
    const result = await match(backend([guide(4)], undefined, [row]));
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.items.map(item => item.id), [id(4)]);
  }
});

test('a missing or non-itinerary public shape rejects an exact candidate as malformed', async () => {
  for (const row of [{...exactGuide(1), missing: true}, {...exactGuide(1), summaryOnly: true}]) {
    const result = await match(backend([guide(4)], undefined, [row]));
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.items.map(item => item.id), [id(4)]);
  }
});

test('an uncertain exact candidate cannot return as a destination fallback', async () => {
  const malformed = exactGuide(1);
  delete malformed.version;
  for (const [name, candidate] of [
    ['version mismatch', exactGuide(1, [saved[0]], {currentVersion: 2, currentPlaces: [saved[0], saved[1]]})],
    ['missing ranked version', malformed],
    ['stale overlap', exactGuide(1, [saved[0]], {currentPlaces: []})],
  ]) {
    const result = await match(backend([guide(1), guide(4)], undefined, [candidate]));
    assert.equal(result.status, 'partial', name);
    assert.deepEqual(result.items.map(({id, match}) => [id, match.kind]), [[id(4), 'destination']], name);
  }
});

test('empty exact results still allow a normalized city fallback inside eligible context', async () => {
  const db = backend([guide(4)]);
  assert.deepEqual(await readTripGuideMatches(null, null, env, db.fetch, saved), {status: 'empty', items: []});
  assert.equal(db.calls.length, 0);
  const result = await readTripGuideMatches(null, 'Hong Kong', env, db.fetch, saved);
  assert.deepEqual(result.items[0].match, {kind: 'destination', matchedPlaceIds: []});
  assert.equal(db.calls[1].searchParams.get('trip_match_city'), 'eq.hong kong');
});
