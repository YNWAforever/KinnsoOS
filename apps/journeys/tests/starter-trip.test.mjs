import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import recipes from '../lib/editorial/starters.json' with {type:'json'};
import world from '../lib/places/world-data.json' with {type:'json'};
import {readStarterTrip, starterTripHref} from '../lib/studio/starter-trip.ts';

const origin = 'https://test.supabase.co';
const env = {KINNSO_SUPABASE_URL:origin, KINNSO_LEGACY_AUTH_ORIGIN:origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN:origin, KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
const active = async url => {
  assert.equal(url.pathname, '/rest/v1/places');
  const ids = url.searchParams.get('id');
  return Response.json(world.places.filter(place => ids.includes(place.id))
    .map(place => ({id:place.id, status:'active', provider_place_id:'wikidata:'+place.qid})).reverse());
};
const nara = recipes.find(recipe => recipe.key === 'nara-kofukuji-yakushiji-rail');
const naraDirections = ['近鉄奈良駅', '大和西大寺駅', '西ノ京駅'];
const labels = {
  en: ['Day 1', 'Source'],
  'zh-HK': ['第 1 天', '資料來源'],
  'zh-tw': ['第 1 天', '資料來源'],
  ja: ['1日目', '出典']
};

test('all nine reviewed recipes produce localized previews with ordered attraction links', async () => {
  assert.equal(recipes.length, 9);
  for (const recipe of recipes) {
    const {key, locale} = recipe;
    const result = await readStarterTrip(key, locale, env, active);
    assert.equal(result.status, 'ready', key+'/'+locale);
    const {preview} = result;
    const [dayTitle, source] = labels[locale];
    const articleUrl = 'https://www.kinnso.ai/'+locale.toLowerCase()+'/articles/'+recipe.id;
    const href = '/'+(locale === 'zh-HK' ? 'zh-HK' : 'en')+'/workroom/plan?starter='+key+'&lang='+locale;
    const places = recipe.placeIds.map(id => world.places.find(place => place.id === id));
    assert.equal(preview.key, key);
    assert.equal(preview.locale, locale);
    assert.equal(preview.title, recipe.route);
    assert.equal(preview.dayTitle, dayTitle);
    assert.equal(preview.city, world.cities[places[0].cityId].names[locale]);
    assert.deepEqual(preview.stops.map(stop => stop.title), places.map(place => place.names[locale]));
    assert.equal(preview.stops.length, recipe.placeIds.length);
    for (const stop of preview.stops) {
      assert.deepEqual(Object.keys(stop).sort(), ['title', 'url']);
      assert.match(stop.url, new RegExp('^/'+locale+'/places/[^/]+$'));
    }
    assert.deepEqual(preview.directions, recipe === nara ? naraDirections : []);
    assert.equal(preview.articleTitle, recipe.title);
    assert.equal(preview.articleUrl, articleUrl);
    assert.equal(preview.note, source+': '+recipe.title+'\n'+articleUrl);
    assert.equal(preview.href, href);
    assert.equal(starterTripHref(key, locale), href);
    assert.equal(preview.digest, createHash('sha256').update(JSON.stringify([
      key, locale, preview.stops.map(stop => stop.title), preview.directions, articleUrl
    ]), 'utf8').digest('hex'));
    if (recipe === nara) {
      assert.deepEqual(preview.stops.map(stop => stop.title), ['興福寺', '薬師寺']);
    }
  }
});

test('changing a resolved attraction title changes the digest', async () => {
  const original = await readStarterTrip(nara.key, nara.locale, env, active);
  assert.equal(original.status, 'ready');
  const place = world.places.find(place => place.id === nara.placeIds[0]);
  const title = place.names.ja;
  try {
    place.names.ja = title+'（更新）';
    const changed = await readStarterTrip(nara.key, nara.locale, env, active);
    assert.equal(changed.status, 'ready');
    assert.equal(changed.preview.stops[0].title, title+'（更新）');
    assert.notEqual(changed.preview.digest, original.preview.digest);
  } finally {
    place.names.ja = title;
  }
});

test('invalid directions omit the recipe, including a list split from its route title', async () => {
  const directions = nara.directions;
  try {
    for (const invalid of [['興福寺'], [''], ['   '], [], ['Station', 'Station'],
      ['x'.repeat(201)], Array.from({length:9}, (_, index) => 'Station '+index),
      [42], null, 'Station', nara.route.split(' → ')]) {
      nara.directions = invalid;
      assert.deepEqual(await readStarterTrip(nara.key, nara.locale, env, active), {status:'absent'});
    }
    delete nara.directions;
    const result = await readStarterTrip(nara.key, nara.locale, env, active);
    assert.equal(result.status, 'ready');
    assert.deepEqual(result.preview.directions, []);
  } finally {
    nara.directions = directions;
  }
});

test('a whitespace-padded direction matching a whitespace-padded attraction omits the recipe', async () => {
  const place = world.places.find(place => place.id === nara.placeIds[0]);
  const title = place.names.ja;
  const directions = nara.directions;
  try {
    place.names.ja = ' 興福寺 ';
    nara.directions = [' 興福寺 '];
    assert.deepEqual(await readStarterTrip(nara.key, nara.locale, env, active), {status:'absent'});
  } finally {
    place.names.ja = title;
    nara.directions = directions;
  }
});

test('unknown, withdrawn and unavailable starters preserve inventory status', async () => {
  assert.deepEqual(await readStarterTrip('unknown', 'ja', env, active), {status:'absent'});
  assert.deepEqual(await readStarterTrip(nara.key, 'en', env, active), {status:'absent'});
  assert.deepEqual(await readStarterTrip(nara.key, 'ja',
    {...env, KINNSO_ARCHIVE_WITHDRAWALS:JSON.stringify([nara.id])}, active), {status:'absent'});
  assert.deepEqual(await readStarterTrip(nara.key, 'ja', env, async () => { throw Error('offline'); }),
    {status:'unavailable'});
});
