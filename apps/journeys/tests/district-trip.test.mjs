import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDistrictConnection, parseTripDistrictDay, districtConnectionSlot,
} from '../lib/contracts/trips.ts';

const uuid = seed => `${seed.repeat(8)}-${seed.repeat(4)}-4${seed.repeat(3)}-8${seed.repeat(3)}-${seed.repeat(12)}`;
// The six occurrences the adoption mints, in travel order.
const wx = uuid('a'), wy = uuid('b'), wz = uuid('c');   // first walk, 3 stops
const xy = uuid('d'), xz = uuid('e'), xw = uuid('f');   // second walk, 3 stops
const all = [wx, wy, wz, xy, xz, xw];
const connection = {
  from: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  to: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  minutes: 12,
  directions: 'Exit the mall at the harbour-side door and follow the covered walkway.',
  arrival: 'Arrive beside the ferry pier ramp.',
  access: 'Step-free, open 06:00-23:00.',
  checkedOn: '2026-11-28',
};
const district = {
  editionId: '33333333-3333-4333-8333-333333333333',
  market: 'west-kowloon',
  connection: {...connection},
  firstGuideId: '11111111-1111-4111-8111-111111111111',
  secondGuideId: '22222222-2222-4222-8222-222222222222',
  firstPublicationId: '44444444-4444-4444-8444-444444444444',
  secondPublicationId: '55555555-5555-4555-8555-555555555555',
  afterStopId: wz, beforeStopId: xy,
};
const stops = ids => ids.map(id => ({ id }));

test('a complete reviewed connector is accepted', () => {
  assert.deepEqual(parseDistrictConnection(connection), connection);
});

test('an incomplete or malformed connector is rejected instead of guessed', () => {
  for (const broken of [
    null, undefined, 'directions', [], {},
    {...connection, directions: ''},
    {...connection, access: '   '},
    {...connection, arrival: undefined},
    {...connection, checkedOn: null},
    {...connection, minutes: 0},
    {...connection, minutes: 1000},
    {...connection, minutes: 12.5},
    {...connection, minutes: '12'},
  ]) assert.equal(parseDistrictConnection(broken), null, JSON.stringify(broken));
});

test('six occurrences place the connector after the third by identity', () => {
  assert.equal(districtConnectionSlot(stops(all), wz, xy), 2);
  assert.equal(all.length, 6);
});

test('renumbered positions do not move the connector', () => {
  // apply_trip_command renumbers position on reorder/delete; the helper reads
  // occurrence ids only, so it must be unaffected by any position field.
  const withPositions = [{ id: wx, position: 9 }, { id: wy, position: 4 }, { id: wz, position: 7 },
    { id: xy, position: 0 }, { id: xz, position: 1 }, { id: xw, position: 2 }];
  assert.equal(districtConnectionSlot(withPositions, wz, xy), 2);
});

test('an added day keeps the connector while its boundary occurrences stay consecutive', () => {
  // Day 2 holds the first walk; a newly added day 3 holds the second walk. The
  // flattened travel order is unchanged, so the connector still belongs after wz.
  const day2 = stops([wx, wy, wz]);
  const addedDay3 = stops([xy, xz, xw]);
  const flattened = [...day2, ...addedDay3];
  assert.equal(districtConnectionSlot(flattened, wz, xy), 2);
  // Moving the second walk's first stop behind its sibling breaks adjacency.
  assert.equal(districtConnectionSlot([...day2, xz, xy, xw].map(id => ({ id })), wz, xy), -1);
});

test('reorder or deletion silences a connector that no longer describes the walk', () => {
  assert.equal(districtConnectionSlot(stops([wx, wy, xy, wz, xz, xw]), wz, xy), -1);
  assert.equal(districtConnectionSlot(stops([wx, wy, wz, xz, xw]), wz, xy), -1);
  assert.equal(districtConnectionSlot(stops([wx, wy, wz, wy, xy, xz, xw]), wz, xy), -1);
  assert.equal(districtConnectionSlot(stops([wz]), wz, xy), -1);
  assert.equal(districtConnectionSlot([], wz, xy), -1);
});

test('a reader result is accepted only when complete and occurrence ids are UUIDs', () => {
  assert.deepEqual(parseTripDistrictDay(district), district);
  for (const broken of [
    null, [], {}, {...district, connection: null},
    {...district, editionId: ''},
    {...district, editionId: 'not-a-uuid'},
    {...district, firstGuideId: undefined},
    {...district, firstPublicationId: null},
    {...district, secondPublicationId: '22222222'},
    {...district, afterStopId: 2},
    {...district, beforeStopId: undefined},
    {...district, afterStopId: district.beforeStopId},
  ]) assert.equal(parseTripDistrictDay(broken), null, JSON.stringify(broken));
});
