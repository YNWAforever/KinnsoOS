import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareManualTripDraft} from '../lib/studio/manual-trip.ts';
import {restorableDeviceDrafts} from '../lib/trips/guest-drafts.ts';

const tripIntent = {planSource:'place', cityId:'Q1490', placeId:'Q615183', locale:'en',
  destinationId:'11111111-1111-4111-8111-111111111111'};
const input = {title:'Tokyo weekend', timezone:'Asia/Tokyo', startDate:'',
  note:'', days:[{title:'Day 1', stops:['Sensō-ji']}]};
const identity = {id:'trip-one', ownerId:'guest-tokyo'};

test('manual trip creation carries the resolved destination into the device draft and through recovery', () => {
  const draft = prepareManualTripDraft({...input, destinationId:tripIntent.destinationId, tripIntent}, identity);
  assert.equal(draft.destinationId, '11111111-1111-4111-8111-111111111111');
  assert.deepEqual(draft.tripIntent, tripIntent);
  assert.notEqual(draft.tripIntent, tripIntent);
  assert.deepEqual(restorableDeviceDrafts([structuredClone(draft)]), [draft]);
});

test('an unresolved selection keeps its context without creating a destination link', () => {
  const unresolved = {...tripIntent, destinationId:null};
  const draft = prepareManualTripDraft({...input, tripIntent:unresolved}, identity);
  assert.deepEqual(draft.tripIntent, unresolved);
  assert.equal(draft.destinationId, undefined);
  assert.deepEqual(restorableDeviceDrafts([structuredClone(draft)]), [draft]);
});

test('device recovery strips a forged destination and malformed context but retains the itinerary', () => {
  const draft = prepareManualTripDraft(input, identity);
  const forged = {...draft, destinationId:tripIntent.destinationId, tripIntent:{...tripIntent, topic:'forged'}};
  assert.deepEqual(restorableDeviceDrafts([forged]), [draft]);
});
