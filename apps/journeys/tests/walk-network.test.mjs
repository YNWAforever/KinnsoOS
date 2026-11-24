import test from 'node:test';
import assert from 'node:assert/strict';
import {destinationPlan, enabledPilotPlan, enabledPilotPlans, marketLabel, reviewedPlan, reviewedPlans} from '../lib/walks/plans.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
delete process.env.KINNSO_WALK_NETWORK_DEMO;

test('the registry keeps five valid, uniquely addressable routes', () => {
  const plans = reviewedPlans();
  assert.equal(plans.length, 5);
  assert.equal(new Set(plans.map(plan => plan.id)).size, plans.length);
  assert.equal(new Set(plans.map(plan => `${plan.locale}:${plan.destinationSlug}`)).size, plans.length);
  for (const plan of plans) {
    assert.ok(['HK', 'TW', 'SG'].includes(plan.market));
    assert.ok(plan.locale === 'zh-hk' || plan.locale === 'zh-tw');
    assert.match(plan.destinationSlug, /^[a-z0-9-]{1,80}$/);
    assert.equal(plan.stops.length, 3);
    assert.ok(plan.stops.every(stop => stop.id && stop.name.trim() && stop.detail.trim()));
  }
  assert.equal(plans.filter(plan => plan.demo).length, 3);
  assert.equal(marketLabel('SG'), '新加坡');
});

test('demo routes stay opt-in while the two pilots stay enabled', () => {
  assert.deepEqual(enabledPilotPlans().map(plan => plan.id),
    ['west-kowloon-waterfront', 'xinyi-taipei-101']);
  assert.equal(enabledPilotPlan('zh-hk')?.id, 'west-kowloon-waterfront');
  process.env.KINNSO_WALK_NETWORK_DEMO = 'true';
  try {
    assert.equal(enabledPilotPlans().length, 4);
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
      assert.equal(enabledPilotPlans().length, 5);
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
