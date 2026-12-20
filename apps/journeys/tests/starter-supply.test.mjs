import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyStarterPublishedCoverage, sortStarterSupply, starterSupplyCopy } from '../lib/studio/starter-supply.ts';

const placeA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const placeB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const placeC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const guideId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const guide = {id: guideId, title: 'Temple walk', creatorHandle: 'named-creator'};

test('counts distinct reviewed Places and projects only public guide identity', () => {
  assert.deepEqual(classifyStarterPublishedCoverage([placeA, placeA, placeB], {
    id: guideId, title: 'Temple walk', creatorHandle: 'named-creator',
    matchedPlaceIds: [placeB],
  }), {
    status: 'partial', matchedStopCount: 1, totalStopCount: 2,
    guide: {id: guideId, title: 'Temple walk', creatorHandle: 'named-creator'},
  });

  const stops = Object.freeze([placeB, placeA, placeA.toUpperCase()]);
  const match = Object.freeze({
    ...guide, matchedPlaceIds: Object.freeze([placeB, placeA.toUpperCase(), placeA]),
    itineraryPlaceIds: [placeC, placeB, placeA],
  });
  assert.deepEqual(classifyStarterPublishedCoverage(stops, match), {
    status: 'covered', matchedStopCount: 2, totalStopCount: 2, guide,
  });
  assert.deepEqual(stops, [placeB, placeA, placeA.toUpperCase()]);
  assert.deepEqual(match.matchedPlaceIds, [placeB, placeA.toUpperCase(), placeA]);
});

test('a confirmed empty result is uncovered for a valid route', () => {
  assert.deepEqual(classifyStarterPublishedCoverage([placeA, placeB, placeA], null), {
    status: 'uncovered', matchedStopCount: 0, totalStopCount: 2,
  });
});

test('invalid route or guide data fails closed', () => {
  for (const ids of [[], [placeA, 'invalid'], [null], Array(201).fill(placeA), null]) {
    assert.deepEqual(classifyStarterPublishedCoverage(ids, null), {status: 'unavailable'});
    assert.deepEqual(classifyStarterPublishedCoverage(ids, {...guide, matchedPlaceIds: [placeA]}), {status: 'unavailable'});
  }

  for (const patch of [
    {id: 'invalid'}, {title: ''}, {title: ' '}, {title: null},
    {creatorHandle: null}, {creatorHandle: ''}, {creatorHandle: 'bad handle'},
    {creatorHandle: 'a'.repeat(81)}, {matchedPlaceIds: []}, {matchedPlaceIds: null},
    {matchedPlaceIds: [placeA, 'invalid']}, {matchedPlaceIds: [placeC]},
    {matchedPlaceIds: [placeA, placeC]}, {matchedPlaceIds: Array(201).fill(placeA)},
  ]) {
    assert.deepEqual(classifyStarterPublishedCoverage([placeA, placeB], {
      ...guide, matchedPlaceIds: [placeA], ...patch,
    }), {status: 'unavailable'}, JSON.stringify(patch));
  }
});

const uncovered = {status: 'uncovered', matchedStopCount: 0, totalStopCount: 2};
const partial = {status: 'partial', matchedStopCount: 1, totalStopCount: 2, guide};
const covered = {status: 'covered', matchedStopCount: 2, totalStopCount: 2, guide};
const unavailable = {status: 'unavailable'};

test('sorts by confirmed coverage while preserving input order for ties', () => {
  const items = Object.freeze([
    {key: 'a', publishedCoverage: unavailable}, {key: 'b', publishedCoverage: covered},
    {key: 'c', publishedCoverage: partial}, {key: 'd', publishedCoverage: uncovered},
    {key: 'e', publishedCoverage: partial}, {key: 'f', publishedCoverage: uncovered},
    {key: 'g', publishedCoverage: unavailable}, {key: 'h', publishedCoverage: covered},
  ]);
  const result = sortStarterSupply(items);
  assert.notEqual(result, items);
  assert.deepEqual(result.map(item => item.key), ['d', 'f', 'c', 'e', 'b', 'h', 'a', 'g']);
  assert.deepEqual(items.map(item => item.key), ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  assert.deepEqual(sortStarterSupply([]), []);
});

test('English and Hong Kong Chinese copy describes each status and names its guide link', () => {
  const en = starterSupplyCopy.en;
  const zh = starterSupplyCopy['zh-HK'];
  assert.equal(en.coverageNote, 'Published coverage reflects current eligible public guides and does not measure demand.');
  assert.equal(en.shelfUnavailable, 'Published guide coverage is temporarily unavailable. You can still start a private guide from any reviewed route.');
  assert.equal(en.viewGuide, 'View published guide');
  assert.equal(en.guideLabel(guide.title), 'View published guide: Temple walk');
  assert.deepEqual([uncovered, partial, covered, unavailable].map(en.status), [
    'No eligible published guide yet',
    'Best eligible guide covers 1 of 2 reviewed stops',
    'Eligible published guide covers all 2 reviewed stops',
    'Published guide coverage could not be checked',
  ]);
  assert.equal(zh.coverageNote, '已發布涵蓋情況反映目前符合資格的公開攻略，並不代表需求。');
  assert.equal(zh.shelfUnavailable, '已發布攻略涵蓋情況暫時未能核對。你仍可從任何已核對路線建立私人攻略。');
  assert.equal(zh.viewGuide, '查看已發布攻略');
  assert.equal(zh.guideLabel('廟宇漫步'), '查看已發布攻略：廟宇漫步');
  assert.deepEqual([uncovered, partial, covered, unavailable].map(zh.status), [
    '暫未有符合資格的已發布攻略',
    '最符合的已發布攻略涵蓋 2 個已核對站點中的 1 個',
    '已發布攻略涵蓋全部 2 個已核對站點',
    '暫時未能核對已發布攻略涵蓋情況',
  ]);
});
