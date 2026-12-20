import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_GUIDE_MATCH_PLACE_IDS, parseGuideMatchPlaceIds, tripGuideMatchPlaceIds } from '../lib/trips/match-place-ids.ts';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('public Place lists are bounded before normalization and deduplication', () => {
  assert.equal(MAX_GUIDE_MATCH_PLACE_IDS, 200);
  assert.deepEqual(parseGuideMatchPlaceIds([B, A.toUpperCase(), A]), [A, B]);
  assert.deepEqual(parseGuideMatchPlaceIds([]), []);
  assert.deepEqual(parseGuideMatchPlaceIds(Array(200).fill(A)), [A]);
  for (const input of [null, A, [null], [A, 'bad'], [' ' + B], Array(201).fill(A)]) {
    assert.equal(parseGuideMatchPlaceIds(input), null);
  }
});

test('only valid saved stop identities across days contribute', () => {
  assert.deepEqual(tripGuideMatchPlaceIds({days: [
    {stops: [{placeId: B}, {placeId: null}, {placeId: B}, {placeId: 'bad'}]},
    {stops: [{placeId: A.toUpperCase()}, {}]},
  ]}), [A, B]);
  for (const input of [null, {}, {days: 'invalid'}, {days: [null]}, {days: [{stops: {}}]}]) {
    assert.deepEqual(tripGuideMatchPlaceIds(input), []);
  }
});
