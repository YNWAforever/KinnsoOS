import assert from 'node:assert/strict';
import test from 'node:test';
import {publicLanguages} from '../lib/seo/public-language.ts';
import {
  JOURNEY_STAGES, TRIP_INTENT_SURFACES, makeTripIntentHref, parseTripIntentContext,
} from '../lib/journey-flow/contracts.ts';

test('the trip intent surfaces and journey stages are fixed', () => {
  assert.deepEqual(TRIP_INTENT_SURFACES, ['place', 'city', 'answer']);
  assert.deepEqual(JOURNEY_STAGES, [
    'plan_started', 'planner_opened', 'device_trip_saved',
    'account_trip_saved', 'matched_guide_opened',
    'matched_guide_bookmarked', 'trip_returned', 'booking_interest',
  ]);
});

test('planning context carries only bounded identifiers', () => {
  assert.deepEqual(parseTripIntentContext(new URLSearchParams(
    'planSource=place&cityId=Q243&destinationId=11111111-1111-4111-8111-111111111111&placeId=Q243'
  ), 'en'), {
    planSource: 'place', cityId: 'Q243',
    destinationId: '11111111-1111-4111-8111-111111111111', locale: 'en', placeId: 'Q243',
  });
  assert.equal(parseTripIntentContext(new URLSearchParams('planSource=place&cityId=Paris'), 'en'), null);
  assert.equal(parseTripIntentContext(new URLSearchParams('planSource=answer&cityId=Q243&topic=../../x'), 'en'), null);
  assert.equal(parseTripIntentContext(new URLSearchParams('planSource=answer&cityId=Q243&topic=safe-answer_1'), 'en')?.topic, 'safe-answer_1');
  assert.equal(parseTripIntentContext(new URLSearchParams('planSource=answer&cityId=Q243&topic='+ 'a'.repeat(116)), 'en')?.topic.length, 116);
});

test('invalid, duplicate, unrelated and overlong fields fail closed', () => {
  const base = 'planSource=city&cityId=Q243';
  for (const query of [
    'cityId=Q243', 'planSource=city', 'planSource=other&cityId=Q243',
    'planSource=city&cityId=Q0', 'planSource=city&cityId=Q0243', 'planSource=city&cityId=q243',
    'planSource=city&cityId=Q243%0A', 'planSource=city&cityId=Q'+'1'.repeat(128),
    base+'&destinationId=', base+'&destinationId=Q243', base+'&placeId=Q243', base+'&topic=valid',
    base+'&cityId=Q243', base+'&locale=en', base+'&prompt=private', base+'&planSource=place',
    'planSource=place&cityId=Q243&placeId=Paris', 'planSource=place&cityId=Q243&placeId=Q'+'1'.repeat(128),
    'planSource=answer&cityId=Q243&topic='+'a'.repeat(117), 'planSource=answer&cityId=Q243&topic=safe%0A',
  ]) assert.equal(parseTripIntentContext(new URLSearchParams(query), 'en'), null, query);
  assert.equal(parseTripIntentContext(new URLSearchParams(base), 'fr'), null);
});

test('public locales use the canonical account-language Studio link', () => {
  for (const locale of publicLanguages) {
    const query = 'planSource=city&cityId=Q243';
    const context = parseTripIntentContext(new URLSearchParams(query), locale);
    assert.deepEqual(context, {planSource:'city', cityId:'Q243', destinationId:null, locale});
    const accountLocale = locale === 'zh-HK' ? 'zh-HK' : 'en';
    assert.equal(makeTripIntentHref(locale, context), '/' + accountLocale + '/workroom/plan?' + query);
  }
  const query = 'planSource=place&cityId=Q90&destinationId=11111111-1111-4111-8111-111111111111&placeId=Q243';
  assert.equal(makeTripIntentHref('ja', parseTripIntentContext(new URLSearchParams(query), 'ja')),
    '/en/workroom/plan?' + query);
});
