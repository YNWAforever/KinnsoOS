import test from 'node:test';
import assert from 'node:assert/strict';
import {parseAgentDraft} from '../lib/agent-connect/draft.ts';
import {restorableDeviceDrafts} from '../lib/trips/guest-drafts.ts';
import {
  guestTripFromProposal,
  guideDraftFromProposal,
  proposalReviewDigest,
  proposalStopIds,
} from '../lib/agent-connect/proposal-review.ts';

const sourceUrl = 'https://www.kinnso.ai/en/places/tokyo-tower';
const guideId = 'ABCDEF01-2345-4678-90AB-CDEF0123FFFF';
const stopIds = [
  'abcdef01-2345-4678-90ab-cdef01230001',
  'abcdef01-2345-4678-90ab-cdef01230002',
  'abcdef01-2345-4678-90ab-cdef01230003',
];
const placeId = '005bf5f4-35a4-5a6a-b206-039042ceec2c';
const secondPlaceId = 'edade34e-75b1-5aba-a31b-da600c8789c4';
const thirdPlaceId = '3726b19e-ffe3-55d4-a237-8144bdbe2406';
const tokyoDestinationId = '22222222-2222-4222-8222-222222222222';
const hongKongDestinationId = '44444444-4444-4444-8444-444444444444';
const identity = {id: 'proposal-trip', ownerId: 'guest-owner'};

function proposal(kind, city = 'Paris') {
  return parseAgentDraft({
    version: 1,
    kind,
    title: '東京 café walk',
    city,
    summary: 'Unicode summary 旅程',
    stops: [
      {name: 'Same', note: 'First note', sourceUrl},
      {name: 'Same', note: 'Second note'},
    ],
  });
}

function tokyoChoice(stopIndex, id, title, destinationId = tokyoDestinationId) {
  return {
    stopIndex,
    placeId: id,
    title,
    city: 'Tokyo',
    country: 'Japan',
    cityId: 'Q1490',
    timezone: 'Asia/Tokyo',
    destinationId,
  };
}

test('proposal stop identities are stable lowercase UUIDs through the tenth stop', () => {
  assert.deepEqual(proposalStopIds(guideId, 3), stopIds);
  assert.deepEqual(proposalStopIds(guideId.toLowerCase(), 3), stopIds);
  assert.notDeepEqual(proposalStopIds(tokyoDestinationId, 3), stopIds);
  const all = proposalStopIds(guideId, 10);
  assert.deepEqual(all.slice(0, 3), stopIds);
  assert.equal(all[9], 'abcdef01-2345-4678-90ab-cdef0123000a');
  assert.equal(new Set(all).size, 10);
});

test('proposal identities require a complete guide UUID and a valid proposal stop count', () => {
  for (const invalid of [null, '', guideId.slice(0, -4) + 'zzzz', guideId + '\n', guideId.replaceAll('-', '')]) {
    assert.throws(() => proposalStopIds(invalid, 2), /INVALID/);
    assert.throws(() => guideDraftFromProposal(proposal('guide'), [], invalid), /INVALID/);
  }
  for (const count of [0, -1, 1.5, 11, NaN]) {
    assert.throws(() => proposalStopIds(guideId, count), /INVALID/);
  }
});

test('duplicate titles retain independent stop and Place identities in proposal order', () => {
  const draft = proposal('guide');
  const choices = [tokyoChoice(1, secondPlaceId, 'Sensō-ji Temple'), tokyoChoice(0, placeId, 'Tokyo Tower')];
  const guide = guideDraftFromProposal(draft, choices, guideId);
  assert.deepEqual(guide.content.days[0].stops.map(stop => [stop.title, stop.placeId, stop.walkStopId]), [
    ['Same', placeId, stopIds[0]],
    ['Same', secondPlaceId, stopIds[1]],
  ]);
  assert.deepEqual(draft, proposal('guide'));
  for (const mismatch of [stopIds.slice(0, 1), stopIds, [stopIds[1], stopIds[0]]]) {
    assert.throws(() => guideDraftFromProposal(draft, choices, guideId, mismatch), /INVALID/);
  }
});

test('reviewed trip and guide proposals keep duplicate stops, notes and references', () => {
  const tripDraft = proposal('trip');
  const guideInput = proposal('guide');
  const associations = [tokyoChoice(0, placeId, 'Tokyo Tower')];
  const trip = guestTripFromProposal(tripDraft, associations, identity, 'en', 'UTC');
  const guide = guideDraftFromProposal(guideInput, associations, guideId);

  assert.equal(trip.days.length, 1);
  assert.deepEqual(trip.days[0].stops.map(stop => stop.title), ['Same', 'Same']);
  assert.deepEqual(trip.days[0].stops.map(stop => stop.travellerNote), ['First note', 'Second note']);
  assert.equal(trip.days[0].stops[0].proposalSourceUrl, sourceUrl);
  assert.equal(trip.days[0].stops[1].proposalSourceUrl, undefined);
  assert.equal(trip.proposal.origin, 'assistant-proposal');
  assert.equal(trip.proposal.summary, tripDraft.summary);
  assert.equal(trip.startDate, null);
  assert.equal(trip.days[0].stops[0].startMinuteOfDay, null);
  assert.equal(guide.content.days[0].stops[1].description, 'Second note');
  assert.equal(guide.content.days[0].stops[0].placeId, placeId);
  assert.equal(guide.content.days[0].stops[1].placeId, null);
  assert.deepEqual(guide.content.days[0].stops.map(stop => stop.walkStopId), stopIds.slice(0, 2));
  assert.equal(guide.summary, guideInput.summary);
  assert.equal(guide.city, guideInput.city);

  assert.equal(trip.title, tripDraft.title);
  assert.equal(trip.proposal.city, tripDraft.city);
  assert.equal(trip.origin, 'manual');
  assert.equal(trip.purpose, 'personal');
  assert.deepEqual(trip.pendingPhotos, []);
  assert.equal(trip.id, identity.id);
  assert.equal(trip.ownerId, identity.ownerId);
  assert.equal(trip.days[0].title, 'Day 1');
  assert.equal(trip.days[0].stops[0].placeId, placeId);
  assert.equal(trip.days[0].stops[1].placeId, undefined);
  assert.equal(trip.days[0].stops[0].durationMinutes, null);
  assert.equal(trip.days[0].stops[1].durationMinutes, null);
  assert.deepEqual(trip.guideContext, {cityId: 'Q1490', destinationId: tokyoDestinationId});
  assert.equal(guide.title, guideInput.title);
  assert.equal(guide.content.days.length, 1);
  assert.deepEqual(guide.content.days[0].stops.map(stop => stop.title), ['Same', 'Same']);
  assert.equal(guide.content.days[0].stops[0].description, 'First note');
  assert.equal(guide.content.days[0].stops[0].startMinuteOfDay, null);
  assert.equal(guide.content.days[0].stops[0].durationMinutes, null);
  assert.equal(guide.content.days[0].stops[1].startMinuteOfDay, null);
  assert.equal(guide.content.days[0].stops[1].durationMinutes, null);
  const [restored] = restorableDeviceDrafts([structuredClone(trip)]);
  assert.deepEqual(restored.proposal, trip.proposal);
  assert.deepEqual(restored.guideContext, trip.guideContext);
  assert.equal(restored.days[0].stops[0].proposalSourceUrl, sourceUrl);
  assert.equal(restored.days[0].stops[0].placeId, placeId);
  assert.equal(restored.days[0].stops[1].travellerNote, 'Second note');
});

test('proposal city text does not choose the timezone', () => {
  const trip = guestTripFromProposal(proposal('trip', 'Tokyo'), [], identity, 'en', 'America/New_York');
  assert.equal(trip.timezone, 'America/New_York');
});

test('two confirmed Places in one reviewed city may supply that city timezone', () => {
  const associations = [
    tokyoChoice(0, placeId, 'Tokyo Tower'),
    tokyoChoice(1, secondPlaceId, 'Sensō-ji Temple'),
  ];
  const trip = guestTripFromProposal(proposal('trip', 'Paris'), associations, identity, 'zh-HK', 'UTC');
  assert.equal(trip.timezone, 'Asia/Tokyo');
  assert.deepEqual(trip.guideContext, {cityId: 'Q1490', destinationId: tokyoDestinationId});
  assert.equal(trip.days[0].title, '第 1 天');
  assert.equal(trip.days[0].stops[0].placeId, placeId);
  assert.equal(trip.days[0].stops[1].placeId, secondPlaceId);
});

test('changing one association changes the review digest and leaves the other stop intact', () => {
  const draft = proposal('trip');
  const associations = [
    tokyoChoice(0, placeId, 'Tokyo Tower'),
    tokyoChoice(1, secondPlaceId, 'Sensō-ji Temple'),
  ];
  const before = proposalReviewDigest({draft, associations});
  const changed = [
    associations[0],
    {...associations[1], placeId: thirdPlaceId, title: 'Ueno Park'},
  ];
  const after = proposalReviewDigest({draft, associations: changed});

  assert.equal(typeof before, 'string');
  assert.notEqual(before, after);
  assert.equal(changed[0].placeId, placeId);
  assert.equal(associations[1].placeId, secondPlaceId);

  const trip = guestTripFromProposal(draft, changed, identity, 'en', 'UTC');
  assert.equal(trip.days[0].stops[0].placeId, placeId);
  assert.equal(trip.days[0].stops[1].placeId, thirdPlaceId);
  assert.equal(trip.days[0].stops[0].travellerNote, 'First note');
  assert.equal(trip.days[0].stops[1].travellerNote, 'Second note');
});

test('associations are keyed by stop index and reject duplicate or out-of-range indexes', () => {
  const draft = proposal('trip');
  assert.throws(() => guestTripFromProposal(draft, [
    tokyoChoice(0, placeId, 'Tokyo Tower'),
    tokyoChoice(0, secondPlaceId, 'Sensō-ji Temple'),
  ], identity, 'en', 'UTC'));
  assert.throws(() => guestTripFromProposal(draft, [
    tokyoChoice(2, placeId, 'Tokyo Tower'),
  ], identity, 'en', 'UTC'));
  assert.throws(() => guideDraftFromProposal(proposal('guide'), [
    tokyoChoice(0, placeId, 'Tokyo Tower'),
    { ...tokyoChoice(1, secondPlaceId, 'Sensō-ji Temple'), stopIndex: 0 },
  ], guideId));
});

test('confirmed Places in different cities keep the fallback timezone', () => {
  const trip = guestTripFromProposal(proposal('trip', 'Tokyo'), [
    tokyoChoice(0, placeId, 'Tokyo Tower'),
    {
      stopIndex: 1,
      placeId: 'dd36d496-90e7-57b9-8abe-fcced0c0b8bb',
      title: 'Victoria Peak',
      city: 'Hong Kong',
      country: 'Hong Kong',
      cityId: 'Q8646',
      timezone: 'Asia/Hong_Kong',
      destinationId: hongKongDestinationId,
    },
  ], identity, 'en', 'UTC');
  assert.equal(trip.timezone, 'UTC');
  assert.equal(trip.guideContext, undefined);
});

test('guide context requires confirmed reviewed Places with one approved destination mapping', () => {
  const draft = proposal('trip', 'Tokyo');
  const missingMapping = guestTripFromProposal(draft, [
    tokyoChoice(0, placeId, 'Tokyo Tower', null),
    {stopIndex: 1, placeId: secondPlaceId, title: 'Sensō-ji Temple', city: 'Tokyo', country: 'Japan', cityId: 'Q1490'},
  ], identity, 'en', 'UTC');
  assert.equal(missingMapping.guideContext, undefined);
  const mixedMappings = guestTripFromProposal(draft, [
    tokyoChoice(0, placeId, 'Tokyo Tower'),
    tokyoChoice(1, secondPlaceId, 'Sensō-ji Temple', thirdPlaceId),
  ], identity, 'en', 'UTC');
  assert.equal(mixedMappings.guideContext, undefined);
  const unlinked = guestTripFromProposal(draft, [], identity, 'en', 'UTC');
  assert.equal(unlinked.guideContext, undefined);
});
