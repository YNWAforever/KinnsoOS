import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePilotEvent, parsePublicPilotEvent } from '../lib/telemetry/pilot.ts';

const uuid = () => crypto.randomUUID();
const base = () => ({ phase: 'walk_viewed', requestId: uuid(), sessionId: uuid(), flowId: uuid(), walkId: 'west-kowloon-waterfront' });

test('walk phases carry a walk id, a flow and no private trip or guide identity', () => {
  for (const phase of ['walk_viewed','walk_saved','walk_stop_visited','walk_completed','walk_trip_copy']) {
    const event = { ...base(), phase, publicationId: uuid() };
    assert.deepEqual(parsePilotEvent(event), event);
    assert.deepEqual(parsePublicPilotEvent(event), event);
  }
  for (const patch of [{ walkId: undefined }, { walkId: 'Not A Walk' }, { walkId: 'x'.repeat(81) },
    { flowId: undefined }, { guideId: uuid() }, { tripId: uuid() }, { revision: 1 }, { experienceId: uuid() },
    { publicationId: 'not-a-uuid' }]) {
    assert.equal(parsePilotEvent({ ...base(), ...patch }), null);
    assert.equal(parsePublicPilotEvent({ ...base(), ...patch }), null);
  }
});

test('guide and trip phases reject a walk identity instead of silently mixing funnels', () => {
  const guideId = uuid();
  const guide = { phase: 'guide_viewed', requestId: uuid(), sessionId: uuid(), flowId: uuid(), guideId };
  assert.deepEqual(parsePilotEvent(guide), guide);
  assert.equal(parsePilotEvent({ ...guide, walkId: 'west-kowloon-waterfront' }), null);
  assert.equal(parsePilotEvent({ ...guide, publicationId: uuid() }), null);
  assert.equal(parsePilotEvent({ ...guide, phase: 'walk_saved' }), null);
  const trip = { phase: 'edited', requestId: uuid(), sessionId: uuid(), tripId: uuid(), revision: 2 };
  assert.deepEqual(parsePilotEvent(trip), trip);
  assert.equal(parsePilotEvent({ ...trip, walkId: 'west-kowloon-waterfront' }), null);
});

test('walk events stay anonymous-only and are never sent with an account identity', () => {
  const event = { ...base(), phase: 'walk_trip_copy' };
  assert.deepEqual(parsePublicPilotEvent(event), event);
  assert.equal(parsePublicPilotEvent({ ...event, revision: 3 }), null);
  assert.equal(parsePublicPilotEvent({ ...event, tripId: uuid() }), null);
});
