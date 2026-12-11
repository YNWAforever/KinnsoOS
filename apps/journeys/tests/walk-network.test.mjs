import test from 'node:test';
import assert from 'node:assert/strict';
import {articlePlan, destinationPlan, enabledPilotPlan, enabledPilotPlans, marketLabel, reviewedPlan, reviewedPlans} from '../lib/walks/plans.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
delete process.env.KINNSO_WALK_NETWORK_DEMO;

test('the registry keeps seven valid, uniquely addressable routes', () => {
  const plans = reviewedPlans();
  assert.equal(plans.length, 7);
  assert.equal(new Set(plans.map(plan => plan.id)).size, plans.length);
  // Two destinations now carry two routes each; route ids stay unique without it.
  assert.equal(plans.filter(plan => plans.filter(peer => peer.locale === plan.locale && peer.destinationSlug === plan.destinationSlug).length === 2).length, 4);
  for (const plan of plans) {
    assert.ok(['HK', 'TW', 'SG'].includes(plan.market));
    assert.ok(plan.locale === 'zh-hk' || plan.locale === 'zh-tw');
    assert.match(plan.destinationSlug, /^[a-z0-9-]{1,80}$/);
    assert.equal(plan.stops.length, 3);
    assert.ok(plan.stops.every(stop => stop.id && stop.name.trim() && stop.detail.trim()));
  }
  assert.equal(plans.filter(plan => plan.demo).length, 5);
  assert.equal(marketLabel('SG'), '新加坡');
});

test('demo routes stay opt-in while the two pilots stay enabled', () => {
  assert.deepEqual(enabledPilotPlans().map(plan => plan.id),
    ['west-kowloon-waterfront', 'xinyi-taipei-101']);
  assert.equal(enabledPilotPlan('zh-hk')?.id, 'west-kowloon-waterfront');
  process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
  try {
    assert.equal(enabledPilotPlans().length, 6);
    assert.equal(destinationPlan('central-mid-levels', 'zh-hk')?.id, 'central-mid-levels-demo');
    assert.equal(destinationPlan('dadaocheng', 'zh-tw')?.id, 'dadaocheng-demo');
  } finally {
    delete process.env.KINNSO_WALK_NETWORK_DEMO;
  }
  assert.equal(destinationPlan('central-mid-levels', 'zh-hk'), null);
  assert.equal(destinationPlan('xinyi', 'zh-tw')?.id, 'xinyi-taipei-101');
});

test('a third market joins with its market flag and the demo flag', () => {
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW,SG';
  try {
    assert.equal(enabledPilotPlans().length, 2);
    process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
    try {
      assert.equal(enabledPilotPlans().length, 7);
      assert.equal(destinationPlan('marina-bay', 'zh-hk')?.market, 'SG');
      assert.equal(destinationPlan('marina-bay', 'zh-tw'), null);
    } finally {
      delete process.env.KINNSO_WALK_NETWORK_DEMO;
    }
  } finally {
    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
  }
});

test('a route stays addressable by id for approvals even when its market is off', () => {
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'TW';
  try {
    assert.equal(enabledPilotPlan('zh-hk'), null);
    assert.equal(reviewedPlan('west-kowloon-waterfront')?.title, '西九海濱散步路線');
    assert.equal(reviewedPlan('marina-bay-demo')?.title, '濱海灣散步路線');
  } finally {
    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
  }
});

test('each enabled article resolves its own route instead of being shadowed by its language peer', () => {
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW,SG';
  process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
  try {
    const enabled = enabledPilotPlans();
    assert.equal(enabled.length, 7);
    // Taking the first enabled plan for a language only ever reaches two of these
    // five articles; the rest share a language with an earlier route.
    assert.equal(new Set(enabled.map(plan => enabledPilotPlan(plan.locale)?.id)).size, 2);
    for (const plan of enabled) {
      assert.equal(articlePlan(plan.slug, plan.locale)?.id, plan.id, plan.slug);
      // The article route and the walk detail route load the same registered plan.
      assert.equal(reviewedPlan(articlePlan(plan.slug, plan.locale)?.id ?? '')?.id, plan.id);
    }
    for (const locale of ['zh-hk', 'zh-tw']) {
      const shared = enabled.filter(plan => plan.locale === locale);
      assert.equal(new Set(shared.map(plan => articlePlan(plan.slug, plan.locale)?.id)).size, shared.length);
    }
  } finally {
    delete process.env.KINNSO_WALK_NETWORK_DEMO;
    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
  }
});

test('an article resolves only for its authored language and enabled market', () => {
  const westKowloon = 'kj-tips-must-go-hong-kong-west-kowloon-cultural-district';
  const taipei = 'tips-travel-taiwan-taipei-101-info';
  assert.equal(articlePlan(westKowloon, 'zh-hk')?.destinationSlug, 'west-kowloon');
  assert.equal(articlePlan(taipei, 'zh-tw')?.destinationSlug, 'xinyi');
  assert.equal(articlePlan(westKowloon, 'zh-tw'), null);
  assert.equal(articlePlan(taipei, 'zh-hk'), null);
  assert.equal(articlePlan('demo-central-mid-levels', 'zh-hk'), null);
  process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW,SG';
  try {
    assert.equal(articlePlan('demo-marina-bay', 'zh-hk'), null);
    process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
    try {
      assert.equal(articlePlan('demo-central-mid-levels', 'zh-hk')?.destinationSlug, 'central-mid-levels');
      assert.equal(articlePlan('demo-dadaocheng', 'zh-tw')?.destinationSlug, 'dadaocheng');
      assert.equal(articlePlan('demo-marina-bay', 'zh-hk')?.destinationSlug, 'marina-bay');
    } finally {
      delete process.env.KINNSO_WALK_NETWORK_DEMO;
    }
  } finally {
    process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
  }
});
