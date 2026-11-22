import test from 'node:test';
import assert from 'node:assert/strict';
import {restorableDeviceDrafts} from '../lib/trips/guest-drafts.ts';
import {enabledPilotPlan} from '../lib/walks/plans.ts';
import {walkTripCopy, walkTripCopyId, walkTripCopyOwner} from '../lib/walks/trip-copy.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';

for (const locale of ['zh-hk', 'zh-tw']) test(`${locale} walk copy is one editable device trip without creator attribution`, () => {
  const walk = enabledPilotPlan(locale);
  const copy = walkTripCopy(walk);
  assert.equal(copy.id, walkTripCopyId(walk.id));
  assert.equal(copy.id, `walk-${walk.id}`);
  assert.equal(copy.ownerId, walkTripCopyOwner(walk.id));
  assert.equal(copy.origin, 'manual');
  assert.equal(copy.purpose, 'personal');
  assert.equal(copy.title, walk.title);
  assert.equal(copy.timezone, locale === 'zh-tw' ? 'Asia/Taipei' : 'Asia/Hong_Kong');
  assert.equal(copy.startDate, null);
  assert.equal(copy.source, undefined);
  assert.deepEqual(copy.days.map(day => day.stops.map(stop => stop.title)), [walk.stops.map(stop => stop.name)]);
  assert.equal(copy.days[0].stops.some(stop => stop.source !== undefined), false);
  assert.equal(copy.days[0].stops.some(stop => stop.travellerNote !== ''), false);
  assert.equal(copy.days[0].stops.some(stop => stop.title === walk.stops[0].detail), false);
  assert.ok(restorableDeviceDrafts([copy]).length === 1);
  assert.deepEqual(walkTripCopy(walk), copy);
});

test('walk copy refuses a source it cannot represent as a device trip', () => {
  const plan = enabledPilotPlan('zh-hk');
  for (const walk of [
    {...plan, id: 'not a valid id'},
    {...plan, title: '  '},
    {...plan, stops: plan.stops.slice(0, 2)},
    {...plan, stops: plan.stops.map((stop, index) => index ? stop : {...stop, name: ' '})},
    {...plan, stops: plan.stops.map((stop, index) => index ? stop : {...stop, name: 'x'.repeat(201)})},
  ]) assert.throws(() => walkTripCopy(walk));
});
