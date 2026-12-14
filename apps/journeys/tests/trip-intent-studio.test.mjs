import assert from 'node:assert/strict';
import test from 'node:test';
import {readStudioTripIntent} from '../lib/journey-flow/studio-context.ts';

const destinationId = '11111111-1111-4111-8111-111111111111';
const staleId = '22222222-2222-4222-8222-222222222222';
const place = 'planSource=place&cityId=Q1490&placeId=Q615183';
const env = {KINNSO_ENVIRONMENT:'local', KINNSO_SUPABASE_URL:'http://127.0.0.1:3496',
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
