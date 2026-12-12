import test from 'node:test';
import assert from 'node:assert/strict';
import {localizedEntryPath, publicFilterSuffix} from '../lib/routing/localized-entries.ts';
import {guideHasTranslatedText} from '../lib/seo/catalogue-readings/shared.ts';
import {readingsFor, readingOf, translatedFields} from '../lib/seo/catalogue-readings/server.ts';

test('only the ten public entries accept additional languages', () => {
  for (const path of ['', 'about','agent','contact','creators','explore','for-creators','for-business','legal/creator-terms','merchants']) {
    assert.equal(localizedEntryPath(path), path);
  }
  for (const path of ['studio','ops','merchant','trips','auth/callback','other']) assert.equal(localizedEntryPath(path), null);
  assert.equal(publicFilterSuffix('explore',{q:'京都',city:'Kyoto',page:'2',next:'/en/trips'}), '?q=%E4%BA%AC%E9%83%BD&city=Kyoto&page=2');
  assert.equal(publicFilterSuffix('contact',{q:'unrelated'}), '');
});

test('translating a place name keeps the original-text notice on an untranslated guide', () => {
  const guide = {kind:'summary',title:'A new guide',summary:'Authored directions',publication:{city:'Kyoto'}};
  const readings = {Kyoto:'京都', 'A translated stop':'已翻譯站點'};
  assert.equal(guideHasTranslatedText(guide, readings),false);
  assert.equal(guideHasTranslatedText({...guide,summary:'A translated stop'},readings),true);
  const itinerary = {...guide,kind:'itinerary',days:[{title:'Day one',stops:[{title:'Original stop',description:'Walk to the park'}]}]};
  assert.equal(guideHasTranslatedText(itinerary,readings),false);
  assert.equal(guideHasTranslatedText({...itinerary,days:[{title:'Day one',stops:[{title:'A translated stop',description:'Continue walking'}]}]},readings),true);
});

test('only currently published matching text is assigned a reading translation', async () => {
  const original = {title:'Three Ways to Read Hollywood Road: Temple, Design and Civic Heritage', slug:'a-guide', privateLabel:'unrelated'};
  const readings = await readingsFor('ja',{title:original.title});
  assert.deepEqual(Object.keys(readings), [original.title]);
  const display = translatedFields(original, ['title'], readings);
  assert.match(display.title, /[ぁ-んァ-ン]/);
  assert.equal(display.slug, original.slug);
  assert.equal(readingOf('An edited new title', readings), 'An edited new title');
  assert.equal(original.title, 'Three Ways to Read Hollywood Road: Temple, Design and Civic Heritage');
  assert.deepEqual(await readingsFor('ja', []), {});
  assert.deepEqual(await readingsFor('fr', original), {});
});
