import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isValidEvidenceUrl,
  parseCompletionSheet,
  parseCompletionWrite,
} from '../lib/guide-completion/contracts.ts';
import {buildPrivatePreparation} from '../lib/guide-completion/checklist.ts';

const firstId = 'aaaaaaaa-0000-4000-8000-000000000001';
const secondId = 'bbbbbbbb-0000-4000-8000-000000000002';
const missingId = 'cccccccc-0000-4000-8000-000000000003';
const requestId = 'dddddddd-0000-4000-8000-000000000004';
const url = 'https://www.kinnso.ai/en/places/tokyo-tower';
const item = {
  id: 'eeeeeeee-0000-4000-8000-000000000001', basis: 'own', title: 'View',
  note: 'Visit before sunset.', stopIds: [firstId],
};
const licensed = {
  id: 'eeeeeeee-0000-4000-8000-000000000002', basis: 'licensed', title: 'Map',
  note: 'Walking route', rightsNote: 'Written permission', stopIds: [firstId, secondId],
};
const reference = {
  id: 'eeeeeeee-0000-4000-8000-000000000003', basis: 'reference', title: 'Hours',
  note: 'Check last entry.', url, stopIds: [],
};
const empty = {revision: 0, items: [], dismissedImportStops: []};
const write = {expectedRevision: 0, requestId, items: [item], dismissedImportStops: []};

test('a sheet round-trips all three bases with independent, canonical values', () => {
  const input = {
    revision: 2, dismissedImportStops: [8, 0, 2],
    items: [
      {...item, id: item.id.toUpperCase(), title: '  View　', note: ' Visit before sunset. '},
      {...licensed, stopIds: [secondId, firstId.toUpperCase(), firstId], rightsNote: ' Written permission '},
      {...reference, importedStopIndex: 9},
    ],
  };
  const original = structuredClone(input);
  const parsed = parseCompletionSheet(input);
  assert.deepEqual(parsed, {
    revision: 2, dismissedImportStops: [0, 2, 8],
    items: [item, licensed, {...reference, importedStopIndex: 9}],
  });
  assert.deepEqual(parseCompletionSheet(parsed), parsed);
  assert.deepEqual(parseCompletionSheet(empty), empty);
  assert.notEqual(parsed.items, input.items);
  assert.notEqual(parsed.items[0].stopIds, input.items[0].stopIds);
  assert.notEqual(parsed.dismissedImportStops, input.dismissedImportStops);
  assert.deepEqual(input, original);
});

test('limits apply to 20 items and 200 distinct stop IDs per item after normalization', () => {
  const ids = Array.from({length: 201}, (_, index) =>
    `aaaaaaaa-0000-4000-8000-${String(index).padStart(12, '0')}`);
  const items = ids.slice(0, 20).map(id => ({...item, id}));
  const stopIds = ids.slice(0, 200);
  items[0].stopIds = [...stopIds, ids[0].toUpperCase()];
  const parsed = parseCompletionSheet({...empty, items});
  assert.equal(parsed.items.length, 20);
  assert.deepEqual(parsed.items[0].stopIds, stopIds);
  for (const [reason, invalid] of [
    ['21 items', [...items, item]],
    ['201 distinct stops', [{...item, stopIds: ids}]],
    ['duplicate item IDs', [item, {...licensed, id: item.id.toUpperCase()}]],
  ]) {
    assert.equal(parseCompletionSheet({...empty, items: invalid}), null, reason);
  }
});

test('text limits count trimmed Unicode code points and reject blanks and control characters', () => {
  for (const [field, limit] of [['title', 200], ['note', 4000], ['rightsNote', 1000]]) {
    const text = '🗼'.repeat(limit);
    const parsed = parseCompletionSheet({...empty, items: [{...licensed, [field]: `　${text} `}]});
    assert.equal(parsed.items[0][field], text, field);
    for (const invalid of ['', '　 ', text + '字', 'note\0', '\ttext', 'a\nb', 'a\u007fb', 'a\u0085b', null]) {
      assert.equal(parseCompletionSheet({...empty, items: [{...licensed, [field]: invalid}]}), null, field);
    }
  }
});

test('only parseable HTTPS links without whitespace or credentials fit the 500 code point limit', () => {
  const prefix = 'https://example.org/';
  const longest = prefix + '🗼'.repeat(500 - prefix.length);
  for (const valid of [url, longest, `${prefix}資料?by=a@b#map`]) {
    assert.equal(isValidEvidenceUrl(valid), true);
    assert.equal(parseCompletionSheet({...empty, items: [{...item, url: valid}]}).items[0].url, valid);
  }
  for (const invalid of [
    '', ' ', longest + '字', ` ${url}`, `${url} `, `${url}\n`, `${url}\u0000`, `${url}\u0085`,
    `${prefix}one two`, `${prefix}one　two`, 'http://example.org', 'javascript:alert(1)',
    'https://', 'https:example.org', 'https:///example.org', 'https://example.org:bad',
    'https://user@example.org', 'https://:secret@example.org', 'https://user:secret@example.org',
    'https://@example.org', 'https://example.org\\path',
  ]) {
    assert.equal(isValidEvidenceUrl(invalid), false, invalid);
    assert.equal(parseCompletionSheet({...empty, items: [{...item, url: invalid}]}), null, invalid);
  }
});

test('reads and writes canonicalize HTTPS hosts while preserving the reference path, query and fragment', () => {
  for (const [input, canonical] of [
    ['https://%65xample.org/reference', 'https://example.org/reference'],
    ['https://example。org/reference', 'https://example.org/reference'],
    ['HTTPS://EXAMPLE%2EORG:443/資料?by=a@b#map', 'https://example.org/資料?by=a@b#map'],
    ['https://example．org:8443/%65#資料', 'https://example.org:8443/%65#資料'],
    ['https://example｡org?link=%65', 'https://example.org?link=%65'],
    ['https://%C3%A9xample.org', 'https://xn--xample-9ua.org'],
  ]) {
    const items = [{...reference, url: input}];
    const expected = [{...reference, url: canonical}];
    assert.equal(isValidEvidenceUrl(input), true);
    assert.deepEqual(parseCompletionWrite({...write, items}).items, expected);
    assert.deepEqual(parseCompletionSheet({...empty, items}).items, expected);
    assert.deepEqual(parseCompletionSheet({...empty, items: expected}).items, expected);
  }
  for (const invalid of [
    'http://%65xample.org', 'https://user@%65xample.org', 'https://@example。org',
    'https://user%40example.org', 'https://example%2Forg', 'https://%ZZexample.org',
    'https://éxample.org/' + 'a'.repeat(480),
  ]) {
    assert.equal(isValidEvidenceUrl(invalid), false);
    assert.equal(parseCompletionWrite({...write, items: [{...reference, url: invalid}]}), null);
  }
});

test('reads and writes reject malformed evidence and incompatible basis fields', () => {
  for (const [reason, invalid] of [
    ['extra field', {...item, verified: true}],
    ['invalid ID', {...item, id: 'invalid'}],
    ['control in ID', {...item, id: `${item.id}\n`}],
    ['non-array attachments', {...item, stopIds: firstId}],
    ['malformed attachment', {...item, stopIds: [firstId, 'temporary']}],
    ['unknown basis', {...item, basis: 'verified'}],
    ['own rights note', {...item, rightsNote: 'Mine'}],
    ['reference rights note', {...reference, rightsNote: 'Permission'}],
    ['missing licensed rights note', {...item, basis: 'licensed'}],
    ['inherited rights note', Object.assign(Object.create({rightsNote: 'Permission'}), item, {basis: 'licensed'})],
    ['invalid optional URL', {...item, url: null}],
    ['missing fields', {}],
    ['non-object', null],
  ]) {
    assert.equal(parseCompletionSheet({...empty, items: [invalid]}), null, reason);
    assert.equal(parseCompletionWrite({...write, items: [invalid]}), null, reason);
  }
});

test('import decisions use proposal indexes 0 through 9 and cannot overlap', () => {
  for (const index of [-1, 0.5, 10, '1', null]) {
    assert.equal(parseCompletionSheet({...empty, items: [{...item, importedStopIndex: index}]}), null);
    assert.equal(parseCompletionSheet({...empty, dismissedImportStops: [index]}), null);
  }
  const derived = [{...item, importedStopIndex: 0}, {...reference, importedStopIndex: 0}];
  const sheet = {...empty, items: derived};
  assert.deepEqual(parseCompletionSheet(sheet), sheet);
  const signedZero = [{...item, importedStopIndex: -0}];
  assert.equal(parseCompletionSheet({...empty, items: signedZero}).items[0].importedStopIndex, 0);
  assert.equal(parseCompletionWrite({...write, items: signedZero}).items[0].importedStopIndex, 0);
  const conflict = {items: derived, dismissedImportStops: [0]};
  assert.equal(parseCompletionSheet({...empty, ...conflict}), null);
  assert.equal(parseCompletionWrite({...write, ...conflict}), null);
});

test('reads and writes require exact envelopes, safe revisions and a write request UUID', () => {
  assert.deepEqual(parseCompletionWrite({
    ...write, requestId: requestId.toUpperCase(), items: [{...item, title: ' View '}],
    dismissedImportStops: [9, 1],
  }), {...write, dismissedImportStops: [1, 9]});
  for (const revision of [-1, 0.1, Number.MAX_SAFE_INTEGER + 1, '0', null, undefined]) {
    assert.equal(parseCompletionSheet({...empty, revision}), null);
    assert.equal(parseCompletionWrite({...write, expectedRevision: revision}), null);
  }
  for (const invalid of ['', 'request', `${requestId} `, null, undefined]) {
    assert.equal(parseCompletionWrite({...write, requestId: invalid}), null);
  }
  for (const invalid of [null, [], {}, {revision: 0, items: []}, {...empty, requestId}, {...empty, items: {}}]) {
    assert.equal(parseCompletionSheet(invalid), null);
  }
  assert.equal(parseCompletionWrite({...write, revision: 1}), null);
  assert.equal(parseCompletionWrite({...write, dismissedImportStops: null}), null);
});

const first = {
  stopId: firstId, dayIndex: 0, stopIndex: 0, title: 'Tower', description: 'Look east.',
  placeId: '005bf5f4-35a4-5a6a-b206-039042ceec2c',
};
const second = {...first, stopId: secondId, stopIndex: 1, description: '', placeId: null};
const imported = {
  proposal: {
    version: 1, kind: 'guide', title: 'Towers', city: '東京', summary: 'Views',
    stops: [{name: 'Tower', note: 'Look east.', sourceUrl: url}, {name: 'Tower', note: 'Look west.'}],
  },
  stopIds: [firstId, secondId],
};
const input = {stops: [first, second], sheet: {...empty, items: [item]}, imported};

test('same-title stops keep independent attachments and missing detail stays a private reminder', () => {
  const prep = buildPrivatePreparation(input);
  assert.equal(prep.stops[0].evidenceIds.includes(item.id), true);
  assert.equal(prep.stops[1].evidenceIds.includes(item.id), false);
  assert.deepEqual(prep.unattachedEvidenceIds, []);
  assert.equal(prep.stops[0].importedReference?.state, 'unreviewed');
  assert.deepEqual(prep, {
    stops: [
      {...first, evidenceIds: [item.id], importedReference: {stopIndex: 0, state: 'unreviewed', url}},
      {...second, evidenceIds: []},
    ],
    unreviewedImportedStopIndexes: [0], unattachedEvidenceIds: [], referenceOnlyItemIds: [],
  });
});

test('evidence and original references follow persisted IDs across edits, moves and reordering', () => {
  const moved = {...first, title: 'Skyline', dayIndex: 2, stopIndex: 3, placeId: null};
  const prep = buildPrivatePreparation({
    ...input, stops: [{...second, stopIndex: 0}, moved],
    sheet: {...empty, items: [item, licensed, reference]},
  });
  assert.deepEqual(prep.stops[0].evidenceIds, [licensed.id]);
  assert.equal(prep.stops[0].importedReference, undefined);
  assert.deepEqual(prep.stops[1], {
    ...moved, evidenceIds: [item.id, licensed.id], importedReference: {stopIndex: 0, state: 'unreviewed', url},
  });
  assert.deepEqual(prep.referenceOnlyItemIds, [reference.id]);
  assert.deepEqual(prep.unattachedEvidenceIds, []);
});

test('a missing link surfaces once even when another attachment survives and a title is reused', () => {
  const replacement = {...first, stopId: null};
  const prep = buildPrivatePreparation({
    ...input, stops: [replacement, second],
    sheet: {...empty, items: [{...item, stopIds: [firstId, missingId]}, licensed, reference]},
  });
  assert.deepEqual(prep.stops, [
    {...replacement, evidenceIds: []}, {...second, evidenceIds: [licensed.id]},
  ]);
  assert.deepEqual(prep.unattachedEvidenceIds, [item.id, licensed.id]);
  assert.deepEqual(prep.unreviewedImportedStopIndexes, [0]);
});

test('review follows saved provenance independently of attachments and preserves the original proposal', () => {
  const original = structuredClone(input);
  const derived = {...reference, stopIds: [secondId], importedStopIndex: 0};
  const reviewed = buildPrivatePreparation({...input, sheet: {...empty, items: [derived]}});
  assert.deepEqual(reviewed.stops[0].importedReference, {stopIndex: 0, state: 'reviewed', url});
  assert.deepEqual(reviewed.stops[0].evidenceIds, []);
  assert.deepEqual(reviewed.stops[1].evidenceIds, [derived.id]);
  assert.deepEqual(reviewed.unreviewedImportedStopIndexes, []);
  const dismissed = buildPrivatePreparation({...input, sheet: {...empty, dismissedImportStops: [0]}});
  assert.deepEqual(dismissed.stops[0].importedReference, {stopIndex: 0, state: 'not-using', url});
  assert.deepEqual(dismissed.unreviewedImportedStopIndexes, []);
  const restored = buildPrivatePreparation({...input, sheet: empty});
  assert.deepEqual(restored.unreviewedImportedStopIndexes, [0]);
  assert.equal(imported.proposal.stops[0].sourceUrl, url);
  assert.deepEqual(input, original);
});

test('rebuilding from prepared stops clears previous links when the current records have none', () => {
  const previous = buildPrivatePreparation(input);
  const rebuilt = buildPrivatePreparation({stops: previous.stops, sheet: empty, imported: null});
  assert.deepEqual(rebuilt.stops, [{...first, evidenceIds: []}, {...second, evidenceIds: []}]);
  assert.equal(previous.stops[0].importedReference.url, url);
});

test('legacy imports list original URL-bearing indexes without guessing stop matches', () => {
  const proposal = {...imported.proposal, stops: [
    ...imported.proposal.stops,
    {name: 'Third', note: 'Another view', sourceUrl: 'https://www.kinnso.ai/en/places/skytree'},
    {name: 'Fourth', note: 'Invalid link', sourceUrl: 'http://example.org'},
  ]};
  const prep = buildPrivatePreparation({...input, imported: {proposal, stopIds: []}});
  assert.deepEqual(prep.unreviewedImportedStopIndexes, [0, 2]);
  assert.deepEqual(prep.stops, [{...first, evidenceIds: [item.id]}, {...second, evidenceIds: []}]);
  const manual = buildPrivatePreparation({...input, imported: null});
  assert.deepEqual(manual.unreviewedImportedStopIndexes, []);
  assert.deepEqual(manual.stops, prep.stops);
});
