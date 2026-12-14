import assert from 'node:assert/strict';
import test from 'node:test';
import {readStudioTripIntent} from '../lib/journey-flow/studio-context.ts';

const destinationId = '11111111-1111-4111-8111-111111111111';
const staleId = '22222222-2222-4222-8222-222222222222';
const place = 'planSource=place&cityId=Q1490&placeId=Q615183';
const env = {KINNSO_ENVIRONMENT:'local', KINNSO_SUPABASE_URL:'http://127.0.0.1:3496',
  KINNSO_APPROVED_SUPABASE_ORIGIN:'http://127.0.0.1:3496', KINNSO_LEGACY_AUTH_ORIGIN:'http://127.0.0.1:3496',
  KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
const prepare = (query, locale, lookup = async () => []) => {
  return readStudioTripIntent(new URLSearchParams(query), locale, env, async url => {
    const request = new URL(url);
    assert.equal(request.pathname, '/rest/v1/places');
    assert.equal(request.searchParams.get('provider_place_id'), 'eq.wikidata:Q1490');
    assert.equal(request.searchParams.get('status'), 'eq.active');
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
