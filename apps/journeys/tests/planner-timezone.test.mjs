import assert from 'node:assert/strict';
import {test} from 'node:test';
import {plannerTimezone} from '../lib/studio/planner-timezone.ts';

test('a reviewed destination zone wins over the device zone', () => {
  assert.equal(plannerTimezone('Asia/Tokyo', 'Asia/Singapore'), 'Asia/Tokyo');
  assert.equal(plannerTimezone('', 'Asia/Singapore'), 'Asia/Singapore');
  assert.equal(plannerTimezone('Invalid/Nowhere', 'Also/Invalid'), 'UTC');
});
