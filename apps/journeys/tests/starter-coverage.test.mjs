import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewedStarterCoverage } from '../lib/studio/starter-coverage.ts';

const placeA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const placeB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const route = (key, ...ids) => ({ key, locale: 'en', route: key, city: 'Tokyo',
  stops: ids.map(placeId => ({ placeId, title: 'Stop' })) });
const routes = [route('first', placeB, placeA, placeA, 'invalid'), route('second', placeB)];
const draft = (...days) => ({ content: { days: days.map(ids => ({ stops: ids.map(placeId => ({ placeId })) })) } });

test('counts distinct valid Places without changing either input', () => {
  const payload = draft([placeA, null], ['invalid', placeA]);
  const before = structuredClone({ routes, payload });
  assert.deepEqual(reviewedStarterCoverage(routes, payload), [{
    route: routes[0], matchedPlaceIds: [placeA], coveredStopCount: 1, totalStopCount: 2,
  }]);
  assert.deepEqual({ routes, payload }, before);
});

test('starter and stop order are independent of day order', () => {
  for (const payload of [draft([placeA], [placeB]), draft([placeB], [placeA])]) {
    assert.deepEqual(reviewedStarterCoverage(routes, payload), [
      { route: routes[0], matchedPlaceIds: [placeB, placeA], coveredStopCount: 2, totalStopCount: 2 },
      { route: routes[1], matchedPlaceIds: [placeB], coveredStopCount: 1, totalStopCount: 1 },
    ]);
  }
});

test('empty and unrelated drafts have no coverage', () => {
  for (const payload of [draft(), draft([]), draft([null, 'invalid']), draft([crypto.randomUUID()])])
    assert.deepEqual(reviewedStarterCoverage(routes, payload), []);
  assert.deepEqual(reviewedStarterCoverage([], draft([placeA])), []);
});
