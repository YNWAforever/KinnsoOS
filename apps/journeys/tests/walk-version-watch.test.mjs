import test from 'node:test';
import assert from 'node:assert/strict';
import {seenWalkVersion, rememberWalkVersion, walkUpdateState, walkVersionKey} from '../lib/walks/version-watch.ts';

const store = data => ({
  setItem(name, value) { data[name] = String(value); },
});
const get = data => key => data[key] ?? null;

test('a device remembers the acknowledged creator version', () => {
  const data = {};
  assert.equal(seenWalkVersion(get(data), 'west-kowloon-waterfront'), null);
  rememberWalkVersion(store(data), 'west-kowloon-waterfront', 3);
  assert.equal(seenWalkVersion(get(data), 'west-kowloon-waterfront'), 3);
  assert.deepEqual(Object.keys(data), [walkVersionKey('west-kowloon-waterfront')]);
  data[walkVersionKey('west-kowloon-waterfront')] = 'not-a-number';
  assert.equal(seenWalkVersion(get(data), 'west-kowloon-waterfront'), null);
  assert.equal(seenWalkVersion(() => { throw new Error('blocked'); }, 'west-kowloon-waterfront'), null);
  rememberWalkVersion(store(data), 'west-kowloon-waterfront', 0);
  assert.equal(data[walkVersionKey('west-kowloon-waterfront')], 'not-a-number');
});

test('an update is only signalled for a newer approved version', () => {
  assert.equal(walkUpdateState(null, 2), 'first-seen');
  assert.equal(walkUpdateState(2, 2), 'current');
  assert.equal(walkUpdateState(3, 2), 'current');
  assert.equal(walkUpdateState(1, 2), 'updated');
  assert.equal(walkUpdateState(1, 0), 'current');
  assert.equal(walkUpdateState(1, Number.NaN), 'current');
});
