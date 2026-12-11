import test from 'node:test';
import assert from 'node:assert/strict';
import {stopNoteState, stopsSummary, expiringWindowDays, noteHistoryRows, walkNoteAction, noteTiming} from '../lib/walks/merchant-stops.ts';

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

test('the branch history keeps only known actions with valid times', () => {
  const rows = [
    {action: 'linkWalkStop', reason: 'Branch linked to a walk stop', at: days(1)},
    {action: 'updateVisitorNote', reason: 'Branch visitor note', at: days(0)},
    {action: 'unlinkWalkStop', reason: null, at: days(-1)},
  ];
  assert.deepEqual(noteHistoryRows(rows), rows);
  assert.equal(noteHistoryRows(null), null);
  assert.equal(noteHistoryRows([{action: 'deleteEverything', reason: null, at: days(0)}]), null);
  assert.equal(noteHistoryRows([{action: 'linkWalkStop', reason: 7, at: days(0)}]), null);
  assert.equal(noteHistoryRows([{action: 'linkWalkStop', reason: null, at: 'soon'}]), null);
  assert.equal(noteHistoryRows(Array.from({length: 21}, () => rows[0])), null);
  assert.equal(walkNoteAction('linkWalkStop'), 'linkWalkStop');
  assert.equal(walkNoteAction('unknown'), null);
});
test('the first branch update is measured from the link that enabled it', () => {
  const base = Date.parse('2026-11-23T10:00:00.000Z');
  const at = minutes => new Date(base + minutes * 60000).toISOString();
  const link = {action: 'linkWalkStop', reason: null, at: at(0)};
  const note = {action: 'updateVisitorNote', reason: null, at: at(12)};
  assert.deepEqual(noteTiming([note, link]), {minutes: 12, firstLinkAt: link.at, firstNoteAt: note.at});
  assert.equal(noteTiming([link]), null);
  assert.equal(noteTiming([note]), null);
  // A note published before the current link does not count for this link.
  assert.equal(noteTiming([{...note, at: at(-5)}, link]), null);
  assert.equal(noteTiming([link, {...note, at: at(0.2)}])?.minutes, 0);
});
