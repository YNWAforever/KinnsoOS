import test from 'node:test';
import assert from 'node:assert/strict';
import {stopNoteState, stopsSummary, expiringWindowDays} from '../lib/walks/merchant-stops.ts';

const now = Date.parse('2026-11-22T12:00:00.000Z');
const days = number => new Date(now + number * 24 * 3600 * 1000).toISOString();

test('a note state follows its expiry, with a reminder window', () => {
  assert.equal(expiringWindowDays, 7);
  assert.equal(stopNoteState(null, null, now), 'none');
  assert.equal(stopNoteState('消息', null, now), 'none');
  assert.equal(stopNoteState(null, days(3), now), 'none');
  assert.equal(stopNoteState('消息', days(30), now), 'live');
  assert.equal(stopNoteState('消息', days(2), now), 'expiring');
  assert.equal(stopNoteState('消息', days(-1), now), 'expired');
  assert.equal(stopNoteState('消息', 'not-a-date', now), 'none');
});

test('the merchant summary counts each state and the reminders', () => {
  const rows = [
    {branchName: 'A', title: 'walk', stopName: 'stop', state: 'live', expiresAt: days(30)},
    {branchName: 'B', title: 'walk', stopName: 'stop', state: 'expiring', expiresAt: days(2)},
    {branchName: 'C', title: 'walk', stopName: 'stop', state: 'expired', expiresAt: days(-2)},
    {branchName: 'D', title: 'walk', stopName: 'stop', state: 'none', expiresAt: null},
  ];
  assert.deepEqual(stopsSummary(rows), {live: 1, expiring: 1, expired: 1, none: 1, reminders: 2});
  assert.deepEqual(stopsSummary([]), {live: 0, expiring: 0, expired: 0, none: 0, reminders: 0});
});
