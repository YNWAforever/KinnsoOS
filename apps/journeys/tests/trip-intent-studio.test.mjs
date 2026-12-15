import assert from 'node:assert/strict';
import test from 'node:test';
import { readTravellerPilotStudioIntent, travellerTripIntentMode } from '../lib/pilot/traveller-request.ts';
import {readStudioTripIntent} from '../lib/journey-flow/studio-context.ts';

const destinationId = '11111111-1111-4111-8111-111111111111';
const staleId = '22222222-2222-4222-8222-222222222222';
const place = 'planSource=place&cityId=Q1490&placeId=Q615183';
const env = {KINNSO_ENVIRONMENT:'local', KINNSO_SUPABASE_URL:'http://127.0.0.1:3496',
  KINNSO_TRIP_INTENT_LOOP_ENABLED:'true',
  KINNSO_APPROVED_SUPABASE_ORIGIN:'http://127.0.0.1:3496', KINNSO_LEGACY_AUTH_ORIGIN:'http://127.0.0.1:3496',
  KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
const activePlace = {id:'edade34e-75b1-5aba-a31b-da600c8789c4', provider_place_id:'wikidata:Q615183', status:'active'};
const prepare = (query, locale, lookup = async () => [], visibility = async () => [activePlace]) => {
  return readStudioTripIntent(new URLSearchParams(query), locale, env, async url => {
    const request = new URL(url);
    if (request.pathname === '/rest/v1/places') {
      assert.equal(request.searchParams.get('id'), 'in.(' + activePlace.id + ')');
      assert.equal(request.searchParams.get('status'), 'eq.active');
      return Response.json(await visibility());
    }
    assert.equal(request.pathname, '/rest/v1/kinnso_trip_destination_approvals');
    assert.equal(request.searchParams.get('city_qid'), 'eq.Q1490');
    return Response.json(await lookup());
  });
};

test('Studio derives the place label and replaces a stale destination UUID with the approved mapping', async () => {
  const result = await prepare(place + '&destinationId=' + staleId, 'en', async () => [{destination_id:destinationId}]);
  assert.equal(result.label, 'Sensō-ji · Tokyo');
  assert.deepEqual(result.context, {planSource:'place', cityId:'Q1490', placeId:'Q615183', destinationId, locale:'en'});
});

test('unresolved mapping leaves the localized selection visible and removes the destination link', async () => {
  const result = await prepare(place + '&destinationId=' + staleId, 'zh-HK', async () => {throw Error('unavailable');});
  assert.equal(result.label, '淺草寺 · 東京');
  assert.equal(result.context.destinationId, null);
});

test('Studio ignores malformed and foreign selections', async () => {
  for (const query of [place + '&cityId=Q1490', place + '&prompt=private',
    'planSource=place&cityId=Q243&placeId=Q615183', 'planSource=city&cityId=Q99999999999']) {
    let lookedUp = false;
    assert.equal(await prepare(query, 'en', async () => {lookedUp = true; return [];}), null);
    assert.equal(lookedUp, false, 'invalid context reached the resolver');
  }
});

test('Studio accepts a reviewed answer in its city after canonical account-language routing', async () => {
  const result = await prepare('planSource=answer&cityId=Q1490&topic=asakusa-walk', 'en', async () => [{destination_id:destinationId}]);
  assert.match(result.label, /浅草駅から雷門・仲見世・浅草寺をどう回る？/);
  assert.equal(result.context.destinationId, destinationId);
  assert.equal(result.context.topic, 'asakusa-walk');
});

test('Studio rejects forged, unknown and missing answer topics before city resolution', async () => {
  for (const topic of ['&topic=osaka-castle-approaches', '&topic=unreviewed-trip', '']) {
    let lookups = 0;
    const result = await prepare('planSource=answer&cityId=Q1490' + topic, 'en', async () => {
      lookups++;
      return [{destination_id:destinationId}];
    });
    assert.equal(lookups, 0, 'ineligible answer reached destination resolution');
    assert.equal(result, null);
  }
});

test('Studio rejects a withdrawn place, and a superseded identity', async () => {
  for (const visibility of [
    async () => [],
    async () => [{...activePlace, provider_place_id:'wikidata:Q1490'}],

  ]) {
    let lookups = 0;
    const result = await prepare(place, 'en', async () => {
      lookups++;
      return [{destination_id:destinationId}];
    }, visibility);
    assert.equal(lookups, 0, 'ineligible place reached destination resolution');
    assert.equal(result, null);
  }
});

test('a place outage keeps a retryable label without a usable destination',async()=>{
  const result=await prepare(place,'en',async()=>[{destination_id:destinationId}],async()=>{throw Error('offline')});
  assert.equal(result?.retry,true);
  assert.equal(result.label,'Sensō-ji · Tokyo');
  assert.equal(result.context.destinationId,null);
});

const runId = '33333333-3333-4333-8333-333333333333';
const placeContext = {planSource:'place',cityId:'Q1490',placeId:'Q615183',locale:'en',destinationId};
const pilotEnv = {
  ...env,
  KINNSO_TRAVELLER_PILOT_RUN_ID: runId,
  KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q1490',
};

function pilotClient(state = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === 'can_use_kinnso_traveller_pilot') {
        return { data: (state.member ?? true) && args?.p_run_id === runId, error: null };
      }
      if (name === 'is_kinnso_traveller_pilot_place') {
        return { data: (state.member ?? true) && (state.reviewed ?? true) && args?.p_run_id === runId, error: null };
      }
      throw Error('unexpected rpc ' + name);
    },
  };
}

function pilotCatalogue({ places = [activePlace], mappings } = {}) {
  const cities = [];
  const transport = async url => {
    const request = new URL(url);
    if (request.pathname === '/rest/v1/places') return Response.json(places);
    assert.equal(request.pathname, '/rest/v1/kinnso_trip_destination_approvals');
    const city = request.searchParams.get('city_qid')?.replace(/^eq\./, '');
    cities.push(city);
    return Response.json(typeof mappings === 'function' ? mappings(city, cities.length) : mappings ?? [{ destination_id: destinationId }]);
  };
  return { cities, transport };
}

test('Studio falls back to generic planning without an enabled contextual mode', async () => {
  for (const overrides of [
    {},
    { KINNSO_TRAVELLER_PILOT_RUN_ID: '', KINNSO_TRAVELLER_PILOT_CITY_IDS: '' },
    { KINNSO_TRIP_INTENT_PUBLIC_ENABLED: 'True' },
    { KINNSO_TRIP_INTENT_PUBLIC_ENABLED: 'true', KINNSO_TRIP_INTENT_LOOP_ENABLED: 'false' },
  ]) {
    let reads = 0;
    assert.equal(await readTravellerPilotStudioIntent(
      new URLSearchParams(place), 'en', { ...env, ...overrides }, async () => { reads++; }, null,
    ), null);
    assert.equal(reads, 0);
  }
});

test('partial pilot configuration remains pilot mode and never exposes the public fixture handoff', async () => {
  for (const [pilot, mode] of [
    [{ KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q1490' }, 'pilot'],
    [{ KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q0' }, 'pilot'],
    [{ KINNSO_TRAVELLER_PILOT_CITY_IDS: '   ' }, 'closed'],
    [{ KINNSO_TRAVELLER_PILOT_RUN_ID: '   ', KINNSO_TRAVELLER_PILOT_CITY_IDS: '' }, 'closed'],
  ]) {
    const partial = { ...env, KINNSO_TRIP_INTENT_PUBLIC_ENABLED: 'true', ...pilot };
    assert.equal(travellerTripIntentMode(partial), mode);
    const catalogue = pilotCatalogue();
    assert.equal(await readTravellerPilotStudioIntent(
      new URLSearchParams(place), 'en', partial, catalogue.transport,
    ), null);
  }
  const complete = {
    ...env, KINNSO_TRIP_INTENT_PUBLIC_ENABLED: 'true', KINNSO_TRAVELLER_PILOT_RUN_ID: runId,
    KINNSO_TRAVELLER_PILOT_CITY_IDS: 'Q1490',
  };
  assert.equal(travellerTripIntentMode(complete), 'pilot');
});

test('explicit public mode preserves the anonymous stale-UUID replacement', async () => {
  const catalogue = pilotCatalogue();
  const result = await readTravellerPilotStudioIntent(
    new URLSearchParams(place + '&destinationId=' + staleId), 'en',
    { ...env, KINNSO_TRIP_INTENT_PUBLIC_ENABLED: 'true' }, catalogue.transport, null,
  );
  assert.deepEqual(result.context, placeContext);
  assert.deepEqual(catalogue.cities, ['Q1490']);
});

test('pilot Studio handoff derives the current approved UUID after a live exact-run membership check', async () => {
  const catalogue = pilotCatalogue();
  const client = pilotClient();
  const result = await readTravellerPilotStudioIntent(
    new URLSearchParams(place + '&destinationId=' + staleId), 'en', pilotEnv, catalogue.transport, client,
  );
  assert.deepEqual(result, {
    context: placeContext,
    label: 'Sensō-ji · Tokyo',
  });
  assert.deepEqual(catalogue.cities, ['Q1490', 'Q1490']);
  assert.deepEqual(client.calls.map(call => call.name),
    ['can_use_kinnso_traveller_pilot', 'is_kinnso_traveller_pilot_place']);
  assert.deepEqual({ ...client.calls[0].args }, { p_run_id: runId });
  assert.deepEqual({ ...client.calls[1].args }, {
    p_run_id: runId, p_city_qid: 'Q1490', p_place_id: activePlace.id, p_place_qid: 'Q615183',
  });
});

test('pilot Studio handoff lets a reviewed answer through without a place-review RPC', async () => {
  const catalogue = pilotCatalogue();
  const client = pilotClient();
  const result = await readTravellerPilotStudioIntent(
    new URLSearchParams('planSource=answer&cityId=Q1490&topic=asakusa-walk&destinationId=' + staleId),
    'en', pilotEnv, catalogue.transport, client,
  );
  assert.equal(result.context.destinationId, destinationId);
  assert.equal(result.context.topic, 'asakusa-walk');
  assert.deepEqual(client.calls.map(call => call.name), ['can_use_kinnso_traveller_pilot']);
  assert.deepEqual(catalogue.cities, ['Q1490', 'Q1490']);
});

test('pilot Studio denies signed-out, nonparticipant, removed, unreviewed and stale contexts without a contextual handoff', async () => {
  const signedOut = pilotCatalogue();
  assert.equal(await readTravellerPilotStudioIntent(
    new URLSearchParams(place), 'en', { ...pilotEnv, KINNSO_TRIP_INTENT_PUBLIC_ENABLED: 'true' }, signedOut.transport, null,
  ), null);

  const state = { member: true, reviewed: true };
  const client = pilotClient(state);
  assert.ok(await readTravellerPilotStudioIntent(
    new URLSearchParams(place), 'en', pilotEnv, pilotCatalogue().transport, client,
  ));
  state.member = false;
  assert.equal(await readTravellerPilotStudioIntent(
    new URLSearchParams(place), 'en', pilotEnv, pilotCatalogue().transport, client,
  ), null, 'removed membership must stop the next request');

  assert.equal(await readTravellerPilotStudioIntent(
    new URLSearchParams(place), 'en', pilotEnv, pilotCatalogue().transport, pilotClient({ reviewed: false }),
  ), null);

  const replacement = '44444444-4444-4444-8444-444444444444';
  const stale = pilotCatalogue({
    mappings: (_city, read) => [{ destination_id: read === 1 ? destinationId : replacement }],
  });
  assert.equal(await readTravellerPilotStudioIntent(
    new URLSearchParams(place), 'en', pilotEnv, stale.transport, pilotClient(),
  ), null);
  assert.deepEqual(stale.cities, ['Q1490', 'Q1490']);
});

test('pilot Studio rejects forged cities and topics before exposing a contextual handoff', async () => {
  const catalogue = pilotCatalogue();
  const client = pilotClient();
  assert.equal(await readTravellerPilotStudioIntent(
    new URLSearchParams('planSource=answer&cityId=Q334&topic=gardens-by-the-bay-visit'),
    'en', pilotEnv, catalogue.transport, client,
  ), null);
  assert.deepEqual(catalogue.cities, ['Q334', 'Q1490']);

  const forgedTopic = pilotCatalogue();
  const topicClient = pilotClient();
  assert.equal(await readTravellerPilotStudioIntent(
    new URLSearchParams('planSource=answer&cityId=Q1490&topic=unreviewed-trip'),
    'en', pilotEnv, forgedTopic.transport, topicClient,
  ), null);
  assert.equal(forgedTopic.cities.length, 0);
  assert.equal(topicClient.calls.length, 0);
});
