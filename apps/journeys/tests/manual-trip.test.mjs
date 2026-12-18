import {test} from 'node:test';
import assert from 'node:assert/strict';
import {prepareManualTripDraft} from '../lib/studio/manual-trip.ts';
import {guideDraft, restorableDeviceDrafts} from '../lib/trips/guest-drafts.ts';
import {previewLocalImport} from '../lib/trips/import.ts';

const tripIntent = {planSource:'place', cityId:'Q1490', placeId:'Q615183', locale:'en',
  destinationId:'11111111-1111-4111-8111-111111111111'};
const input = {title:'Tokyo weekend', timezone:'Asia/Tokyo', startDate:'',
  note:'', days:[{title:'Day 1', stops:['Sensō-ji']}]};
const identity = {id:'trip-one', ownerId:'guest-tokyo'};
const guideContext = {cityId:'Q169134', destinationId:'22222222-2222-4222-8222-222222222222'};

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

test('manual drafts keep validated guide context without trip intent or a top-level destination', () => {
  const draft = prepareManualTripDraft({...input, guideContext}, identity);
  assert.deepEqual(draft.guideContext, guideContext);
  assert.equal(Object.hasOwn(draft, 'tripIntent'), false);
  assert.equal(Object.hasOwn(draft, 'destinationId'), false);
  const [restored] = restorableDeviceDrafts([structuredClone(draft)]);
  assert.deepEqual(restored, draft);
  assert.deepEqual(restored.guideContext, guideContext);
  assert.equal(Object.hasOwn(restored, 'tripIntent'), false);
  assert.equal(Object.hasOwn(restored, 'destinationId'), false);
});

test('guide context destination UUIDs are normalized to lowercase', () => {
  const destinationId = 'ABCDEF12-3456-4789-8ABC-DEF123456789';
  const draft = prepareManualTripDraft({...input, guideContext:{...guideContext, destinationId}}, identity);
  const expected = {...guideContext, destinationId:'abcdef12-3456-4789-8abc-def123456789'};
  assert.deepEqual(draft.guideContext, expected);
  assert.deepEqual(restorableDeviceDrafts([structuredClone(draft)])[0].guideContext, expected);
});

test('malformed guide context is omitted while the manual trip still restores', () => {
  const draft = prepareManualTripDraft(input, identity);
  const invalidContexts = [
    {cityId:guideContext.cityId},
    {destinationId:guideContext.destinationId},
    {...guideContext, extra:true},
    42,
    [],
    null,
    'Q169134',
    'q169134',
    'Q0',
    'Q1-extra',
    {...guideContext, cityId:'q169134'},
    {...guideContext, cityId:'Q0'},
    {...guideContext, cityId:'Q1-extra'},
    {...guideContext, destinationId:'not-a-uuid'}
  ];
  for (const guideContext of invalidContexts) {
    const prepared = prepareManualTripDraft({...input, guideContext}, identity);
    assert.deepEqual(prepared, draft);
    const [restored] = restorableDeviceDrafts([structuredClone({...draft, guideContext})]);
    assert.deepEqual(restored, draft);
    assert.equal(Object.hasOwn(restored, 'guideContext'), false);
  }
});

const cyclicContext = {...guideContext};
cyclicContext.destinationId = cyclicContext;
for (const [kind, value] of [['cyclic', cyclicContext], ['BigInt', 123n]]) {
  test(`device recovery discards ${kind} guide context and restores the full itinerary`, () => {
    const draft = prepareManualTripDraft({...input, note:'Keep this note'}, identity);
    const stored = structuredClone({...draft, guideContext:value});
    assert.deepEqual(restorableDeviceDrafts([stored]), [draft]);
  });
}

test('discarding malformed guide context still enforces device size and itinerary limits', () => {
  const draft = prepareManualTripDraft(input, identity);
  const stored = {...draft, guideContext:cyclicContext};
  assert.deepEqual(restorableDeviceDrafts([{...stored, extra:'x'.repeat(4 * 1024 * 1024)}]), []);
  assert.deepEqual(restorableDeviceDrafts([{...stored, days:[]}]), []);
});

test('only valid device guide context is excluded from the 262144-byte import limit', () => {
  const days = Array.from({length:4}, () => ({title:'Day', stops:Array(17).fill('興福寺')}));
  const draft = prepareManualTripDraft({...input, days}, identity);
  let remaining = 262144 - Buffer.byteLength(JSON.stringify(draft));
  for (const stop of draft.days.flatMap(day => day.stops)) {
    const length = Math.min(remaining, 4000);
    stop.travellerNote = 'x'.repeat(length);
    remaining -= length;
  }
  assert.equal(Buffer.byteLength(JSON.stringify(draft)), 262144);
  const preview = previewLocalImport(draft, draft.ownerId);
  assert.equal(preview.ok, true);
  const [restored] = restorableDeviceDrafts([{...draft, guideContext}]);
  assert.deepEqual(restored.guideContext, guideContext);
  const withContext = previewLocalImport(restored, draft.ownerId);
  assert.equal(withContext.ok, true);
  assert.deepEqual(withContext, preview);
  assert.equal(Object.hasOwn(withContext.payload, 'guideContext'), false);

  const tooLarge = {ok:false, reason:'too_large'};
  assert.deepEqual(previewLocalImport({...restored, title:draft.title+'!'}, draft.ownerId), tooLarge);
  assert.deepEqual(previewLocalImport({...restored, guideContext:{...guideContext, extra:true}}, draft.ownerId), tooLarge);
});

test('non-manual device drafts cannot retain a forged guide context', () => {
  const guide = {id:'guide', version:2, title:'Guide', days:[{offset:0, title:'Day',
    stops:[{title:'Stop', startMinuteOfDay:600, durationMinutes:30}]}]};
  const draft = guideDraft(guide, 'guide-copy', 'guest-guide', 'UTC');
  const [restored] = restorableDeviceDrafts([structuredClone({...draft, guideContext})]);
  assert.deepEqual(restored, draft);
  assert.equal(Object.hasOwn(restored, 'guideContext'), false);
});
