import test from 'node:test';
import assert from 'node:assert/strict';
import {accountWalkIds, accountWalkPlans} from '../lib/walks/account-saves.ts';

test('account walk ids are validated and deduplicated', () => {
  assert.deepEqual(accountWalkIds({walkIds: ['west-kowloon-waterfront', 'xinyi']}), ['west-kowloon-waterfront', 'xinyi']);
  assert.deepEqual(accountWalkIds({walkIds: ['west-kowloon-waterfront', 'west-kowloon-waterfront']}), ['west-kowloon-waterfront']);
  assert.deepEqual(accountWalkIds({walkIds: []}), []);
  assert.equal(accountWalkIds(null), null);
  assert.equal(accountWalkIds({walkIds: 'xinyi'}), null);
  assert.equal(accountWalkIds({walkIds: ['Bad Id']}), null);
  assert.equal(accountWalkIds({walkIds: Array.from({length: 101}, () => 'xinyi')}), null);
});

test('only account routes missing from this device are listed', () => {
  const plans = [{id: 'west-kowloon-waterfront', title: 'A'}, {id: 'xinyi', title: 'B'}, {id: 'not-account', title: 'C'}];
  const account = ['west-kowloon-waterfront', 'xinyi', 'unknown-route'];
  assert.deepEqual(accountWalkPlans(plans, new Set(['xinyi']), account).map(plan => plan.id), ['west-kowloon-waterfront']);
  assert.deepEqual(accountWalkPlans(plans, new Set(), []), []);
});
