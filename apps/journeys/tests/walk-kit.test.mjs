import test from 'node:test';
import assert from 'node:assert/strict';
import { readStopNote, saveStopNote, clearStopNote, clearWalkNotes, noteCount, stopNoteLimit } from '../lib/walks/stop-notes.ts';
import { readCompletionDate, markWalkComplete, clearWalkCompletion, walkDoneKey } from '../lib/walks/device-walks.ts';
import { walkSheetText, walkRecapText } from '../lib/walks/walk-sheet.ts';
import { enabledPilotPlan } from '../lib/walks/plans.ts';
import { walkKitEnabled } from '../lib/walks/walk-kit.ts';
import { destinationWalksEnabled } from '../lib/walks/destination-walks.ts';
import { shopNotesEnabled } from '../lib/walks/shop-notes.ts';
import { walkRouteEnabled } from '../lib/walks/preview.ts';

process.env.KINNSO_ARTICLE_PILOT_MARKETS = 'HK,TW';
const store = data => ({
  setItem(name, value) { data[name] = String(value); },
  removeItem(name) { delete data[name]; },
});
const get = data => key => data[key] ?? null;
const stop = { id: 'm-plus', name: 'M+', reviewedId: 'm-plus-reviewed' };

test('a stop note saves trimmed text, follows the reviewed alias and clears', () => {
  const data = {};
  const storage = store(data);
  assert.equal(readStopNote(get(data), 'west-kowloon-waterfront', stop), '');
  assert.equal(saveStopNote(storage, 'west-kowloon-waterfront', stop, '  入館前  先看展覽時間  '), '入館前 先看展覽時間');
  assert.equal(readStopNote(get(data), 'west-kowloon-waterfront', stop), '入館前 先看展覽時間');
  assert.deepEqual(Object.keys(data), ['kinnso:walk-note:v1:west-kowloon-waterfront:m-plus']);
  saveStopNote(storage, 'west-kowloon-waterfront', stop, 'x'.repeat(stopNoteLimit + 50));
  assert.equal(readStopNote(get(data), 'west-kowloon-waterfront', stop).length, stopNoteLimit);
  saveStopNote(storage, 'west-kowloon-waterfront', stop, '   ');
  assert.deepEqual(Object.keys(data), []);
});

test('a note written under the reviewed stop name still appears after republication', () => {
  const data = { 'kinnso:walk-note:v1:west-kowloon-waterfront:m-plus-reviewed': '舊版留下的筆記' };
  assert.equal(readStopNote(get(data), 'west-kowloon-waterfront', stop), '舊版留下的筆記');
  assert.equal(noteCount([{ id: 'west-kowloon-waterfront', stops: [stop] }], get(data))['west-kowloon-waterfront'], 1);
  clearStopNote(store(data), 'west-kowloon-waterfront', stop);
  assert.deepEqual(data, {});
});

test('removing a walk clears every note it ever had, leaving other walks alone', () => {
  const data = {
    'kinnso:walk-note:v1:west-kowloon-waterfront:m-plus': 'a',
    'kinnso:walk-note:v1:west-kowloon-waterfront:m-plus-reviewed': 'b',
    'kinnso:walk-note:v1:another-walk:city-hall': 'c',
    'kinnso:walk-note:v1:west-kowloon-waterfront-extra:m-plus': 'd',
  };
  const removable = {
    keys: Object.keys(data),
    get length() { return this.keys.length; },
    key(index) { return this.keys[index] ?? null; },
    removeItem(name) { this.keys = this.keys.filter(key => key !== name); delete data[name]; },
  };
  clearWalkNotes(removable, 'west-kowloon-waterfront');
  assert.deepEqual(Object.keys(data).sort(), ['kinnso:walk-note:v1:another-walk:city-hall', 'kinnso:walk-note:v1:west-kowloon-waterfront-extra:m-plus']);
  assert.equal(noteCount([{ id: 'west-kowloon-waterfront', stops: [stop] }], () => { throw new Error('blocked') })['west-kowloon-waterfront'], undefined);
});

test('completion dates are read defensively and cleared on demand', () => {
  const data = {};
  assert.equal(readCompletionDate(get(data), 'walk'), null);
  markWalkComplete(store(data), 'walk', '2026-11-22T10:00:00.000Z');
  assert.equal(readCompletionDate(get(data), 'walk'), '2026-11-22T10:00:00.000Z');
  data[walkDoneKey('walk')] = 'not-a-date';
  assert.equal(readCompletionDate(get(data), 'walk'), null);
  data[walkDoneKey('walk')] = '2026-11-22T10:00:00.000Z';
  clearWalkCompletion(store(data), 'walk');
  assert.deepEqual(data, {});
});

test('the street sheet carries the title, credit, numbered stops, shop notes and tip', () => {
  const plan = enabledPilotPlan('zh-hk');
  const walk = { ...plan, credit: { guideId: '11111111-1111-4111-8111-111111111111', name: '陳小明', version: 3 },
    stops: plan.stops.map((stop, index) => index === 1
      ? { ...stop, shopNote: { branchName: '海旁分店', note: '請使用側門。', expiresAt: '2026-11-23T04:00:00.000Z' } }
      : stop) };
  const text = walkSheetText(walk);
  assert.match(text, /^西九海濱散步路線\n陳小明 · 第 3 版/);
  assert.match(text, /1\. M\+ 博物館\n從 M\+ 外圍出發/);
  assert.match(text, /2\. 藝術公園\n/);
  assert.match(text, /分店消息：海旁分店 — 請使用側門。（有效至 2026-11-23）/);
  assert.ok(text.includes(plan.tip));
  assert.match(walkSheetText(plan), /已審核示範路線/);
});

test('the recap names the walk, credit, date and stops without private notes', () => {
  const plan = enabledPilotPlan('zh-hk');
  const walk = { ...plan, credit: { guideId: '11111111-1111-4111-8111-111111111111', name: '陳小明', version: 3 } };
  const text = walkRecapText(walk, '2026-11-22T10:00:00.000Z', 2);
  assert.match(text, /^西九海濱散步路線\n陳小明 · 第 3 版\n完成於 2026-11-22/);
  assert.match(text, /1\. M\+ 博物館/);
  assert.match(text, /此裝置另有 2 則私人筆記，未包含在分享內容。/);
  assert.doesNotMatch(text, /從 M\+ 外圍出發/);
  assert.equal(walkRecapText(walk, null, 0).includes('私人筆記'), false);
});
test('walk routes can run on a preview without synthetic mode', () => {
  const base = {VERCEL_ENV: 'preview', KINNSO_ENVIRONMENT: 'staging', KINNSO_DESTINATION_WALKS: 'true'};
  assert.equal(walkRouteEnabled(base), false);
  assert.equal(walkRouteEnabled({...base, KINNSO_SYNTHETIC_RUN: 'true'}), true);
  assert.equal(walkRouteEnabled({...base, KINNSO_SYNTHETIC_RUN: 'false', KINNSO_WALK_ROUTE: 'true'}), true);
  assert.equal(walkRouteEnabled({...base, KINNSO_ENVIRONMENT: 'local'}), true);
  assert.equal(walkRouteEnabled({...base, KINNSO_WALK_ROUTE: 'true', VERCEL_ENV: 'production'}), false);
  assert.equal(walkKitEnabled({...base, KINNSO_WALK_ROUTE: 'true'}), true);
  assert.equal(walkKitEnabled({...base, KINNSO_WALK_ROUTE: 'true', KINNSO_WALK_KIT: 'false'}), false);
  assert.equal(destinationWalksEnabled({...base, KINNSO_WALK_ROUTE: 'true'}), true);
  assert.equal(destinationWalksEnabled({...base, KINNSO_WALK_ROUTE: 'true', KINNSO_DESTINATION_WALKS: 'false'}), false);
  assert.equal(shopNotesEnabled({...base, KINNSO_WALK_ROUTE: 'true', KINNSO_WALK_SHOP_NOTES: 'true'}), true);
  assert.equal(shopNotesEnabled({...base, KINNSO_WALK_ROUTE: 'true'}), false);
});
