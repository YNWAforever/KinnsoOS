import test from 'node:test';
import assert from 'node:assert/strict';
import {creatorWalkItems, creatorWalkRows} from '../lib/walks/creator-routes.ts';

const guideId = '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f';
const row = {walkId: 'west-kowloon-waterfront', destinationSlug: 'west-kowloon', locale: 'zh-hk', status: 'approved',
  guideId, guideVersion: 1, currentVersion: 1, guideStatus: 'published',
  approvedAt: '2026-11-23T16:18:20.608301+00:00', stale: false};

test('creator rows are validated strictly and capped', () => {
  assert.deepEqual(creatorWalkRows([row]), [row]);
  assert.equal(creatorWalkRows(null), null);
  assert.equal(creatorWalkRows({}), null);
  assert.equal(creatorWalkRows([{...row, walkId: 'Has Space'}]), null);
  assert.equal(creatorWalkRows([{...row, locale: 'en'}]), null);
  assert.equal(creatorWalkRows([{...row, status: 'pending'}]), null);
  assert.equal(creatorWalkRows([{...row, approvedAt: 'not-a-date'}]), null);
  assert.equal(creatorWalkRows([{...row, stale: 'no'}]), null);
  assert.equal(creatorWalkRows(Array.from({length: 101}, () => row)), null);
});

test('each row carries one honest state and only known walks link', () => {
  const [live] = creatorWalkItems([row]);
  assert.equal(live.state, 'live');
  assert.equal(live.title, '西九海濱散步路線');
  assert.equal(live.href, '/zh-hk/walks/west-kowloon-waterfront');

  const [stale] = creatorWalkItems([{...row, stale: true, currentVersion: 2}]);
  assert.equal(stale.state, 'fallsBack');

  const [revoked] = creatorWalkItems([{...row, status: 'revoked'}]);
  assert.equal(revoked.state, 'revoked');

  const [unknown] = creatorWalkItems([{...row, walkId: 'not-in-app'}]);
  assert.equal(unknown.title, 'not-in-app');
  assert.equal(unknown.href, null);
});
