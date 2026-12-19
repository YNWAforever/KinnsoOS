import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOOKING_DATE_HINT_KEY, BOOKING_DATE_HINT_TTL_MS, savedTripDateRange,
  writeBookingDateHint, readBookingDateHint, clearBookingDateHint,
} from '../lib/trips/booking-date-hint.ts';

const now = Date.UTC(2026, 11, 18, 9, 0, 0);
const guide = '11111111-1111-1111-1111-111111111111';
const other = '22222222-2222-2222-2222-222222222222';
const range = { startsOn: '2026-12-20', endsOn: '2026-12-22' };
const record = { version: 1, guideId: guide, ...range, expiresAt: now + 1800000 };
const days = count => Array.from({ length: count }, (_, offset) => ({ offset, title: '', stops: [] }));
const trip = { origin: 'manual', startDate: '2026-12-20', days: days(3) };

function storage() {
  const entries = new Map();
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  };
}

test('saved manual trip uses inclusive UTC calendar dates', () => {
  assert.deepEqual(savedTripDateRange(trip, now), range);
  assert.deepEqual(savedTripDateRange({ ...trip, days: days(1) }, now),
    { startsOn: '2026-12-20', endsOn: null });
  assert.deepEqual(savedTripDateRange({ ...trip, startDate: '2026-12-31' }, now),
    { startsOn: '2026-12-31', endsOn: '2027-01-02' });
  assert.deepEqual(savedTripDateRange({ ...trip, startDate: '2027-01-31' }, now),
    { startsOn: '2027-01-31', endsOn: '2027-02-02' });
  assert.deepEqual(savedTripDateRange({ ...trip, startDate: '2026-12-18' }, now),
    { startsOn: '2026-12-18', endsOn: '2026-12-20' });
});

test('unusable saved trips produce no date range', () => {
  for (const patch of [
    { origin: undefined }, { startDate: null }, { startDate: '' },
    { startDate: '2026-02-30' }, { startDate: '2027-02-30' },
    { startDate: '0000-01-01' }, { startDate: '2026-12-17' },
    { days: days(0) }, { days: days(31) },
  ]) assert.equal(savedTripDateRange({ ...trip, ...patch }, now), null);
});

test('writes only the exact versioned guide and date record', () => {
  const store = storage();
  assert.equal(BOOKING_DATE_HINT_KEY, 'kinnso-booking-date-hint-v1');
  assert.equal(BOOKING_DATE_HINT_TTL_MS, 1800000);
  writeBookingDateHint(guide, { ...range, title: 'private' }, now, store);
  assert.deepEqual(JSON.parse(store.getItem(BOOKING_DATE_HINT_KEY)), record);
  writeBookingDateHint(guide, { ...range, endsOn: null }, now, store);
  assert.deepEqual(JSON.parse(store.getItem(BOOKING_DATE_HINT_KEY)), { ...record, endsOn: null });
});

test('reads only dates until the exact expiry and then clears', () => {
  const store = storage();
  writeBookingDateHint(guide, range, now, store);
  assert.deepEqual(readBookingDateHint(guide, record.expiresAt - 1, store), range);
  assert.equal(readBookingDateHint(guide, record.expiresAt, store), null);
  assert.equal(store.getItem(BOOKING_DATE_HINT_KEY), null);
});

test('invalid records are removed on read even for another guide', () => {
  const invalid = [
    '{',
    ...[
      { version: 2 }, { tripId: 'private' }, { endsOn: undefined },
      { guideId: 'invalid' }, { startsOn: '2027-02-30' },
      { endsOn: '2026-12-19' }, { endsOn: '2027-01-19' },
      { endsOn: '2026-12-32' }, { expiresAt: now - 1 },
      { expiresAt: now + 0.5 }, { expiresAt: null },
    ].map(patch => JSON.stringify({ ...record, ...patch })),
  ];
  const store = storage();
  for (const value of invalid) for (const requested of [guide, other]) {
    store.setItem(BOOKING_DATE_HINT_KEY, value);
    assert.equal(readBookingDateHint(requested, now, store), null, value);
    assert.equal(store.getItem(BOOKING_DATE_HINT_KEY), null, value);
  }
});

test('a valid hint remains available to its original guide after a different guide reads it', () => {
  const store = storage();
  writeBookingDateHint(guide, range, now, store);
  assert.equal(readBookingDateHint(other, now, store), null);
  assert.deepEqual(JSON.parse(store.getItem(BOOKING_DATE_HINT_KEY)), record);
  assert.deepEqual(readBookingDateHint(guide, now, store), range);
  clearBookingDateHint(other, store);
  assert.deepEqual(readBookingDateHint(guide, now, store), range);
  clearBookingDateHint(guide, store);
  assert.equal(readBookingDateHint(guide, now, store), null);

  writeBookingDateHint(guide, range, now, store);
  assert.equal(readBookingDateHint(other, record.expiresAt, store), null);
  assert.equal(store.getItem(BOOKING_DATE_HINT_KEY), null);
});

test('a start date that becomes past at UTC midnight is rejected while the hint is still live', () => {
  const beforeMidnight = Date.UTC(2026, 11, 18, 23, 55);
  const afterMidnight = Date.UTC(2026, 11, 19, 0, 5);
  const dates = savedTripDateRange({ ...trip, startDate: '2026-12-18' }, beforeMidnight);
  assert.deepEqual(dates, { startsOn: '2026-12-18', endsOn: '2026-12-20' });
  const store = storage();
  for (const requested of [guide, other]) {
    writeBookingDateHint(guide, dates, beforeMidnight, store);
    assert.deepEqual(readBookingDateHint(guide, beforeMidnight, store), dates);
    assert.equal(readBookingDateHint(requested, afterMidnight, store), null);
    assert.equal(store.getItem(BOOKING_DATE_HINT_KEY), null);
  }
  const today = { startsOn: '2026-12-19', endsOn: null };
  writeBookingDateHint(guide, today, beforeMidnight, store);
  assert.deepEqual(readBookingDateHint(guide, afterMidnight, store), today);
});

test('remaining lifetime must be no longer than the hint TTL', () => {
  const store = storage();
  for (const requested of [guide, other]) for (const expiresAt of [
    now + BOOKING_DATE_HINT_TTL_MS + 1, Date.UTC(2099, 0, 1),
  ]) {
    store.setItem(BOOKING_DATE_HINT_KEY, JSON.stringify({ ...record, expiresAt }));
    assert.equal(readBookingDateHint(requested, now, store), null);
    assert.equal(store.getItem(BOOKING_DATE_HINT_KEY), null);
  }
  store.setItem(BOOKING_DATE_HINT_KEY, JSON.stringify(record));
  assert.deepEqual(readBookingDateHint(guide, now, store), range);
});

test('a newer write replaces the previous hint', () => {
  const store = storage();
  writeBookingDateHint(guide, range, now, store);
  writeBookingDateHint(other, { ...range, endsOn: null }, now + 1, store);
  assert.deepEqual(JSON.parse(store.getItem(BOOKING_DATE_HINT_KEY)),
    { ...record, guideId: other, endsOn: null, expiresAt: record.expiresAt + 1 });
});

test('a failed replacement removes the previous hint and tolerates removal failure', () => {
  const replacement = { startsOn: '2099-06-10', endsOn: '2099-06-12' };
  const readable = storage();
  writeBookingDateHint(guide, range, now, readable);
  const removable = {
    ...readable,
    setItem() { throw new Error('write failed'); },
  };
  assert.doesNotThrow(() => writeBookingDateHint(guide, replacement, now, removable));
  assert.equal(readable.getItem(BOOKING_DATE_HINT_KEY), null);
  const unremovable = {
    ...storage(),
    setItem() { throw new Error('write failed'); },
    removeItem() { throw new Error('remove failed'); },
  };
  assert.doesNotThrow(() => writeBookingDateHint(guide, replacement, now, unremovable));
});

test('clear removes matching or invalid records and preserves another guide', () => {
  const store = storage();
  writeBookingDateHint(guide, range, now, store);
  clearBookingDateHint(other, store);
  assert.deepEqual(JSON.parse(store.getItem(BOOKING_DATE_HINT_KEY)), record);
  clearBookingDateHint(guide, store);
  assert.equal(store.getItem(BOOKING_DATE_HINT_KEY), null);
  store.setItem(BOOKING_DATE_HINT_KEY, '{');
  clearBookingDateHint(other, store);
  assert.equal(store.getItem(BOOKING_DATE_HINT_KEY), null);
  writeBookingDateHint(guide, range, now, store);
  clearBookingDateHint(undefined, store);
  assert.equal(store.getItem(BOOKING_DATE_HINT_KEY), null);
});

test('throwing or unavailable storage never interrupts callers', () => {
  const fail = () => { throw new Error('storage unavailable'); };
  for (const store of [
    { ...storage(), getItem: fail },
    { ...storage(), setItem: fail },
    { ...storage(), setItem: fail, removeItem: fail },
    { ...storage(), getItem: () => '{', removeItem: fail },
    null, undefined,
  ]) {
    assert.doesNotThrow(() => writeBookingDateHint(guide, range, now, store));
    assert.doesNotThrow(() => readBookingDateHint(guide, now, store));
    assert.doesNotThrow(() => clearBookingDateHint(guide, store));
    assert.doesNotThrow(() => clearBookingDateHint(undefined, store));
  }
  assert.equal(readBookingDateHint(guide, now, null), null);
  assert.equal(readBookingDateHint(guide, now), null);
});
