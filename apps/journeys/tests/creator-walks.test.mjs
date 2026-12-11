import test from 'node:test';
import assert from 'node:assert/strict';
import {creatorWalkItems, creatorWalkMetrics, creatorWalkRows} from '../lib/walks/creator-routes.ts';
import {previewWalk} from '../lib/walks/preview.ts';

// Studio reads the same public availability decision as the walk page.
process.env.KINNSO_ENVIRONMENT = 'local';
process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
delete process.env.KINNSO_WALK_NETWORK_DEMO;

const guideId = '3c4d5e6f-7a8b-4c9d-8e0f-2a3b4c5d6e7f';
const row = {walkId: 'west-kowloon-waterfront', destinationSlug: 'west-kowloon', locale: 'zh-hk', status: 'approved',
  guideId, guideVersion: 1, currentVersion: 1, guideStatus: 'published', guideTitle: 'Guide title', destinationPublished: true,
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

test('each row carries one honest state and only publicly available walks link', () => {
  const [live] = creatorWalkItems([row]);
  assert.equal(live.state, 'live');
  assert.equal(live.title, '西九海濱散步路線');
  assert.equal(live.href, '/zh-hk/walks/west-kowloon-waterfront');

  const [stale] = creatorWalkItems([{...row, stale: true, currentVersion: 2}]);
  assert.equal(stale.state, 'fallsBack');
  assert.equal(stale.href, '/zh-hk/walks/west-kowloon-waterfront');

  const [revoked] = creatorWalkItems([{...row, status: 'revoked'}]);
  assert.equal(revoked.state, 'revoked');

  // Ids without a registry route are authored walks: live only while their destination is public.
  const [unknown] = creatorWalkItems([{...row, walkId: 'creator-abcdef123456'}]);
  assert.equal(unknown.title, 'Guide title');
  assert.equal(unknown.href, '/zh-hk/walks/creator-abcdef123456');
  assert.equal(unknown.state, 'live');

  const [hiddenDestination] = creatorWalkItems([{...row, walkId: 'creator-abcdef123456', destinationPublished: false}]);
  assert.equal(hiddenDestination.state, 'disabled');
  assert.equal(hiddenDestination.href, null);
  const [staleAuthored] = creatorWalkItems([{...row, walkId: 'creator-abcdef123456', stale: true}]);
  assert.equal(staleAuthored.state, 'disabled');
});

test('a walk whose market is disabled is not live and has no public link', () => {
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'TW';
  try {
    const [sgApproved] = creatorWalkItems([{...row, walkId: 'marina-bay-demo', destinationSlug: 'marina-bay', status: 'approved'}]);
    assert.equal(sgApproved.state, 'disabled');
    assert.equal(sgApproved.href, null);
    // A stale approval stays disabled while the public page cannot load at all.
    const [staleDisabled] = creatorWalkItems([{...row, walkId: 'marina-bay-demo', stale: true, currentVersion: 2}]);
    assert.equal(staleDisabled.state, 'disabled');
    assert.equal(staleDisabled.href, null);
    // Revocation is still reported as revocation, but without a link.
    const [revokedDisabled] = creatorWalkItems([{...row, walkId: 'marina-bay-demo', status: 'revoked'}]);
    assert.equal(revokedDisabled.state, 'revoked');
    assert.equal(revokedDisabled.href, null);
  } finally {
    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
  }
});

test('a demo route turns live only with both its market and the demo flag', () => {
  const demo = {...row, walkId: 'central-mid-levels-demo', destinationSlug: 'central-mid-levels'};
  assert.equal(creatorWalkItems([demo])[0].state, 'disabled');
  assert.equal(creatorWalkItems([demo])[0].href, null);
  process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
  try {
    assert.equal(creatorWalkItems([demo])[0].state, 'live');
    assert.equal(creatorWalkItems([demo])[0].href, '/zh-hk/walks/central-mid-levels-demo');
  } finally {
    delete process.env.KINNSO_WALK_NETWORK_DEMO;
  }
});

test('the creator board receives only valid per-route metrics', () => {
  const metrics = creatorWalkMetrics([{walkId: 'west-kowloon-waterfront', views: 3, sessions: 2, saves: 1, firstStops: 1, completed: 0, tripCopies: 1}]);
  assert.ok(metrics);
  const [item] = creatorWalkItems([row], metrics);
  assert.equal(item.metrics?.views, 3);
  assert.equal(item.routeMetrics, null);
  assert.equal(creatorWalkItems([row])[0].metrics, null);
  assert.equal(creatorWalkMetrics(null), null);
  assert.equal(creatorWalkMetrics([{walkId: 'west-kowloon-waterfront', views: -1, sessions: 0, saves: 0, firstStops: 0, completed: 0, tripCopies: 0}]), null);
  assert.equal(creatorWalkMetrics([{walkId: 'Bad Id', views: 1, sessions: 0, saves: 0, firstStops: 0, completed: 0, tripCopies: 0}]), null);
});

test('Studio and the public walk page share one availability answer', () => {
  const cases = [
    ['west-kowloon-waterfront', 'zh-hk'], ['xinyi-taipei-101', 'zh-tw'],
    ['central-mid-levels-demo', 'zh-hk'], ['marina-bay-demo', 'zh-hk'],
  ];
  for (const [walkId, locale] of cases) {
    const [item] = creatorWalkItems([{...row, walkId, locale}]);
    const publicWalk = previewWalk(locale, walkId);
    assert.equal(item.state === 'disabled', publicWalk === null, walkId);
    assert.equal(item.href, publicWalk ? `/${locale}/walks/${walkId}` : null, walkId);
  }
});

test('pre-attribution route totals stay separate from the credited funnel', () => {
  const credited = creatorWalkMetrics([{walkId: 'west-kowloon-waterfront', views: 2, sessions: 2, saves: 1, firstStops: 1, completed: 0, tripCopies: 0}]);
  const routeOnly = creatorWalkMetrics([{walkId: 'west-kowloon-waterfront', views: 9, sessions: 7, saves: 4, firstStops: 1, completed: 1, tripCopies: 0}]);
  const [item] = creatorWalkItems([row], credited, routeOnly);
  assert.equal(item.metrics?.views, 2);
  assert.equal(item.routeMetrics?.views, 9);
});
