import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getTravellerPilotAccess, getTravellerPilotDestinations, isReviewedTravellerPilotPlace, reviewTravellerPilotCandidate,
  readTravellerPilotDestinationAccess,
} from '../lib/pilot/traveller-access.ts';
import { readTripGuideMatches } from '../lib/seo/trip-guide-matches.ts';

const runId = '11111111-1111-4111-8111-111111111111';
const otherRun = '22222222-2222-4222-8222-222222222222';
const destination = '33333333-3333-4333-8333-333333333333';
const origin = 'http://127.0.0.1:49999';
const env = {
  KINNSO_ENVIRONMENT: 'local',
  KINNSO_SUPABASE_URL: origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN: origin,
  KINNSO_LEGACY_AUTH_ORIGIN: origin,
  KINNSO_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixture',
  KINNSO_TRAVELLER_PILOT_RUN_ID: runId,
  KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646',
  KINNSO_TRIP_GUIDE_MATCHING_ENABLED: 'true',
};
const approved = [{ destination_id: destination }];
const entitled = { data: true, error: null };

function actor(result = entitled) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push({ name, args });
      return typeof result === 'function' ? result(name, args) : result;
    },
  };
}

test('uses the supplied actor and designated run, returning only currently approved city QIDs', async () => {
  const client = actor();
  const reads = [];
  const access = await getTravellerPilotAccess(client, {
    ...env, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646, Q1867,Q8646',
  }, async (url, options) => {
    reads.push([url.pathname, url.searchParams.get('city_qid'), options.cache]);
    return Response.json(url.searchParams.get('city_qid') === 'eq.Q8646' ? approved : []);
  });
  assert.deepEqual(access, new Set(['Q8646']));
  assert.deepEqual(client.calls, [{ name: 'can_use_kinnso_traveller_pilot', args: { p_run_id: runId } }]);
  assert.deepEqual(reads, [
    ['/rest/v1/kinnso_trip_destination_approvals', 'eq.Q8646', 'no-store'],
    ['/rest/v1/kinnso_trip_destination_approvals', 'eq.Q1867', 'no-store'],
  ]);
});

test('returns a fresh request-scoped map of verified city destinations', async () => {
  const replacement = '66666666-6666-4666-8666-666666666666';
  let read = 0;
  const client = actor();
  const transport = async url => {
    if (url.searchParams.get('city_qid') === 'eq.Q1867') return Response.json([]);
    read += 1;
    return Response.json([{ destination_id: read === 1 ? destination : replacement }]);
  };
  const destinations = await getTravellerPilotDestinations(client, {
    ...env, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646,Q1867',
  }, transport);
  assert.deepEqual(destinations, new Map([['Q8646', destination]]));
  const next = await getTravellerPilotDestinations(client, env, transport);
  assert.deepEqual(next, new Map([['Q8646', replacement]]));
  assert.deepEqual(destinations, new Map([['Q8646', destination]]));
  assert.deepEqual(await getTravellerPilotAccess(client, env, transport), new Set(['Q8646']));
  assert.equal(await getTravellerPilotDestinations(client, { ...env, KINNSO_TRAVELLER_PILOT_CITY_IDS: '' }), null);
});

test('a different configured run and a later revocation each require a fresh decision', async () => {
  let active = true;
  const client = actor((name, args) => ({ data: active && args.p_run_id === runId, error: null }));
  const transport = async () => Response.json(approved);
  assert.deepEqual(await getTravellerPilotAccess(client, env, transport), new Set(['Q8646']));
  assert.equal(await getTravellerPilotAccess(client, { ...env, KINNSO_TRAVELLER_PILOT_RUN_ID: otherRun }, transport), null);
  active = false;
  assert.equal(await getTravellerPilotAccess(client, env, transport), null);
});

test('missing, malformed or partially valid configuration closes access before any lookup', async () => {
  const client = actor();
  for (const id of [undefined, '', ' ', 'Q8646', runId + ',extra']) {
    assert.equal(await getTravellerPilotAccess(client, { ...env, KINNSO_TRAVELLER_PILOT_RUN_ID: id }), null);
  }
  for (const ids of [undefined, '', '  ', 'Q0', 'q8646', 'Q01', 'Q123456789012', 'Q8646,', 'Q8646,,Q1867', 'Q8646,Taipei']) {
    assert.equal(await getTravellerPilotAccess(client, { ...env, KINNSO_TRAVELLER_PILOT_CITY_IDS: ids }), null);
  }
  assert.deepEqual(client.calls, []);
});

test('signed-out, denied, malformed and failed actor reads stop before public lookups', async () => {
  let reads = 0;
  for (const client of [
    null, actor({ data: false, error: null }), actor({ data: null, error: null }),
    actor({ data: 'true', error: null }), actor({ data: [true], error: null }),
    actor({ data: true, error: { message: 'FORBIDDEN' } }), actor(() => { throw Error('offline'); }),
  ]) {
    assert.equal(await getTravellerPilotAccess(client, env, async () => {
      reads++;
      return Response.json(approved);
    }), null);
  }
  assert.equal(reads, 0);
});

test('withdrawn, ambiguous, corrupt and unavailable mappings cannot reuse an earlier approval', async () => {
  const client = actor();
  assert.deepEqual(await getTravellerPilotAccess(client, env, async () => Response.json(approved)), new Set(['Q8646']));
  for (const rows of [[], [...approved, ...approved], [{ destination_id: 'Q8646' }]]) {
    assert.equal(await getTravellerPilotAccess(client, env, async () => Response.json(rows)), null);
  }
  assert.equal(await getTravellerPilotAccess(client, env, async () => new Response(null, { status: 503 })), null);
});

test('partial mapping outages preserve healthy cities and mark only unresolved configured cities', async () => {
  const twoCities = { ...env, KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q8646,Q1867' };
  let reads = 0;
  const partial = async url => {
    reads++;
    assert.equal(url.pathname, '/rest/v1/kinnso_trip_destination_approvals');
    return url.searchParams.get('city_qid') === 'eq.Q8646'
      ? Response.json(approved) : new Response(null, { status: 503 });
  };
  const partialAccess = await readTravellerPilotDestinationAccess(actor(), twoCities, partial);
  assert.deepEqual(partialAccess, {
    status: 'authorized', destinations: new Map([['Q8646', destination]]), unresolved: new Set(['Q1867']),
  });
  assert.equal(reads, 2);
  assert.deepEqual(await getTravellerPilotDestinations(actor(), twoCities, partial), new Map([['Q8646', destination]]));

  const down = async () => new Response(null, { status: 503 });
  assert.deepEqual(await readTravellerPilotDestinationAccess(actor(), twoCities, down), {
    status: 'authorized', destinations: new Map(), unresolved: new Set(['Q8646', 'Q1867']),
  });
  assert.equal(await getTravellerPilotDestinations(actor(), twoCities, down), null);
  assert.equal(await getTravellerPilotAccess(actor(), twoCities, down), null);
  assert.deepEqual(await readTravellerPilotDestinationAccess(actor(), {
    ...twoCities, KINNSO_SUPABASE_URL: '', KINNSO_APPROVED_SUPABASE_ORIGIN: '', KINNSO_LEGACY_AUTH_ORIGIN: '',
  }, async () => Response.json(approved)), {
    status: 'authorized', destinations: new Map(), unresolved: new Set(['Q8646', 'Q1867']),
  });

  let deniedReads = 0;
  const denied = await readTravellerPilotDestinationAccess(
    actor({ data: false, error: null }), twoCities, async () => { deniedReads++; return Response.json(approved); },
  );
  assert.deepEqual(denied, { status: 'denied' });
  assert.equal(deniedReads, 0);
  for (const client of [null, actor({ data: false, error: null }), actor({ data: null, error: null }), actor({ data: 'true', error: null })]) {
    assert.deepEqual(await readTravellerPilotDestinationAccess(client, env, async () => Response.json(approved)), { status: 'denied' });
  }
  for (const rows of [[], [...approved, ...approved], [{ destination_id: 'Q8646' }]]) {
    assert.deepEqual(await readTravellerPilotDestinationAccess(actor(), env, async () => Response.json(rows)), { status: 'denied' });
  }
  const other = '66666666-6666-4666-8666-666666666666';
  assert.deepEqual(await readTravellerPilotDestinationAccess(actor(), env, async () => Response.json([{ destination_id: other }])), {
    status: 'authorized', destinations: new Map([['Q8646', other]]), unresolved: new Set(),
  });
});

const peak = { id: 'dd36d496-90e7-57b9-8abe-fcced0c0b8bb', provider_place_id: 'wikidata:Q17541', status: 'active' };
const place = { planSource: 'place', cityId: 'Q8646', placeId: 'Q17541', locale: 'en', destinationId: destination };
const placeQuery = new URLSearchParams('planSource=place&cityId=Q8646&placeId=Q17541');
const answerQuery = new URLSearchParams('planSource=answer&cityId=Q8646&topic=star-ferry-piers');

test('a place needs the reviewed catalogue identity and a live review for that exact city and run', async () => {
  const client = actor();
  for (const change of [{ cityId: 'Q1867' }, { placeId: undefined }, { placeId: 'Q0' }, { planSource: 'answer' }]) {
    assert.equal(await isReviewedTravellerPilotPlace(client, env, { ...place, ...change }), false);
  }
  assert.deepEqual(client.calls, []);
  assert.equal(await isReviewedTravellerPilotPlace(client, env, place), true);
  assert.deepEqual(client.calls, [{
    name: 'is_kinnso_traveller_pilot_place',
    args: { p_run_id: runId, p_city_qid: 'Q8646', p_place_id: peak.id, p_place_qid: 'Q17541' },
  }]);
  for (const denied of [null, actor({ data: false, error: null }), actor(() => { throw Error('offline'); })]) {
    assert.equal(await isReviewedTravellerPilotPlace(denied, env, place), false);
  }
});

const guide = {
  id: '44444444-4444-4444-8444-444444444444', title: 'Victoria Peak', summary: 'A walk', city: 'Hong Kong',
  creator_id: '55555555-5555-4555-8555-555555555555', creator_handle: 'fixture-walks', saves_count: 1,
  cover_url: null, destination_id: destination, published_at: '2025-01-01T00:00:00Z',
  status: 'published', synthetic: false, trip_match_visible: true,
};

function catalogue({ places = [peak], mappings = approved, guides = [guide], withdrawn = false, unavailable = false } = {}) {
  const paths = [];
  const transport = async url => {
    paths.push(url.pathname);
    switch (url.pathname) {
      case '/rest/v1/places': return Response.json(places);
      case '/rest/v1/kinnso_trip_destination_approvals': return Response.json(mappings);
      case '/rest/v1/guides': return unavailable ? new Response(null, { status: 503 }) : Response.json(guides);
      case '/rest/v1/creators': return Response.json([{ id: guide.creator_id }]);
      case '/rest/v1/rpc/kinnso_guide':
        return withdrawn
          ? Response.json({ message: 'guide_not_found' }, { status: 404 })
          : Response.json({ kind: 'summary', id: guide.id, title: guide.title, summary: guide.summary, destinationId: destination });
      default: throw Error('unexpected catalogue read');
    }
  };
  return { paths, transport };
}

test('candidate review records a verified place or answer and a guide the public reader can open', async () => {
  for (const [query, locale, expected] of [
    [placeQuery, 'en', place],
    [answerQuery, 'zh-HK', { planSource: 'answer', cityId: 'Q8646', topic: 'star-ferry-piers', destinationId: destination, locale: 'zh-HK' }],
  ]) {
    const { paths, transport } = catalogue();
    const result = await reviewTravellerPilotCandidate(actor(), env, query, locale, transport);
    assert.deepEqual(result, { context: expected, guideId: guide.id });
    assert.equal(paths.filter(path => path === '/rest/v1/guides').length, 1);
    assert.equal(paths.filter(path => path === '/rest/v1/rpc/kinnso_guide').length, 1);
  }
});

test('candidate review rejects a destination replaced after Studio resolves its selection', async () => {
  const replacement = '66666666-6666-4666-8666-666666666666';
  let mappingReads = 0;
  let guideReads = 0;
  const transport = async url => {
    switch (url.pathname) {
      case '/rest/v1/kinnso_trip_destination_approvals':
        mappingReads += 1;
        return Response.json([{ destination_id: mappingReads === 1 ? destination : replacement }]);
      case '/rest/v1/guides':
        guideReads += 1;
        return Response.json([guide]);
      case '/rest/v1/creators': return Response.json([{ id: guide.creator_id }]);
      case '/rest/v1/rpc/kinnso_guide':
        return Response.json({ kind: 'summary', id: guide.id, title: guide.title, summary: guide.summary, destinationId: destination });
      default: throw Error('unexpected catalogue read');
    }
  };
  assert.equal(await reviewTravellerPilotCandidate(actor(), env, answerQuery, 'zh-HK', transport), null);
  assert.equal(mappingReads, 2);
  assert.equal(guideReads, 0);
});

test('candidate review rejects a bare city, forged topic, hidden or unreviewed place and missing coverage', async () => {
  for (const query of ['planSource=city&cityId=Q8646', 'planSource=answer&cityId=Q1867&topic=star-ferry-piers']) {
    assert.equal(await reviewTravellerPilotCandidate(actor(), env, new URLSearchParams(query), 'en', catalogue().transport), null);
  }
  for (const options of [
    { places: [] }, { places: [{ ...peak, provider_place_id: 'wikidata:Q1867' }] },
    { mappings: [] }, { guides: [] }, { guides: [{ ...guide, status: 'draft' }] }, { withdrawn: true },
  ]) {
    assert.equal(await reviewTravellerPilotCandidate(actor(), env, placeQuery, 'en', catalogue(options).transport), null);
  }
  const missingMembership = actor(name => ({ data: name !== 'is_kinnso_traveller_pilot_place', error: null }));
  assert.equal(await reviewTravellerPilotCandidate(missingMembership, env, placeQuery, 'en', catalogue().transport), null);
  const outOfScope = new URLSearchParams('planSource=place&cityId=Q1867&placeId=Q540668');
  const museum = { id: 'cae2e2f1-a5bb-5bc4-a25b-97c7132f9fe6', provider_place_id: 'wikidata:Q540668', status: 'active' };
  assert.equal(await reviewTravellerPilotCandidate(actor(), env, outOfScope, 'en', catalogue({ places: [museum] }).transport), null);
});

test('later guide withdrawal or outage changes the shelf without revoking access or probing it at entry', async () => {
  const client = actor();
  const { paths, transport } = catalogue({ withdrawn: true });
  assert.deepEqual(await getTravellerPilotAccess(client, env, transport), new Set(['Q8646']));
  assert.deepEqual(paths, ['/rest/v1/kinnso_trip_destination_approvals']);
  assert.deepEqual(await readTripGuideMatches(destination, null, env, transport), { status: 'empty', items: [] });
  const outage = catalogue({ unavailable: true });
  assert.deepEqual(await readTripGuideMatches(destination, null, env, outage.transport), { status: 'unavailable', items: [] });
  assert.equal(await reviewTravellerPilotCandidate(client, env, placeQuery, 'en', outage.transport), null);
  const disabled = { ...env, KINNSO_TRIP_GUIDE_MATCHING_ENABLED: 'false' };
  assert.deepEqual(await getTravellerPilotAccess(client, disabled, transport), new Set(['Q8646']));
  const before = paths.length;
  assert.deepEqual(await readTripGuideMatches(destination, null, disabled, transport, [peak.id]), { status: 'unavailable', items: [] });
  assert.equal(paths.length, before);
});
