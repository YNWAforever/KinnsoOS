import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import recipes from '../lib/editorial/starters.json' with {type:'json'};
import world from '../lib/places/world-data.json' with {type:'json'};
import {readStarterTrip, starterTripHref} from '../lib/studio/starter-trip.ts';
import {resolveGuideStarter} from '../lib/editorial/starters.ts';
import {bundledIndex} from '../lib/editorial/archive.ts';
import {restorableDeviceDrafts} from '../lib/trips/guest-drafts.ts';
import {beginGuestTripEdit, changeManualTripStructure, guestTripEditSnapshot} from '../lib/trips/device-trip-editor.ts';
import {previewLocalImport} from '../lib/trips/import.ts';
import {prepareManualTripDraft} from '../lib/studio/manual-trip.ts';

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
const guideContext = {cityId:'Q169134', destinationId:'22222222-2222-4222-8222-222222222222'};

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
    for (const place of places) assert.equal(preview.cityId, place.cityId, key);
    assert.deepEqual(preview.stops.map(stop => stop.title), places.map(place => place.names[locale]));
    assert.deepEqual(preview.stops.map(stop => stop.placeId), recipe.placeIds);
    assert.equal(preview.stops.length, recipe.placeIds.length);
    for (const stop of preview.stops) {
      assert.deepEqual(Object.keys(stop).sort(), ['placeId', 'title', 'url']);
      assert.match(stop.url, new RegExp('^/'+locale+'/places/[^/]+$'));
    }
    assert.deepEqual(preview.directions, recipe === nara ? naraDirections : []);
    assert.equal(preview.articleTitle, recipe.title);
    assert.equal(preview.articleUrl, articleUrl);
    assert.equal(preview.note, source+': '+recipe.title+'\n'+articleUrl);
    assert.equal(preview.href, href);
    assert.equal(starterTripHref(key, locale), href);
    assert.equal(preview.digest, createHash('sha256').update(JSON.stringify([
      key, locale, preview.stops.map(stop => stop.title), preview.directions, articleUrl, recipe.title
    ]), 'utf8').digest('hex'));
    if (recipe === nara) {
      assert.equal(preview.cityId, 'Q169134');
      assert.deepEqual(preview.stops.map(stop => stop.title), ['興福寺', '薬師寺']);
    }
    const expectedZone = preview.cityId === 'Q169134' ? 'Asia/Tokyo' : preview.cityId === 'Q8646' ? 'Asia/Hong_Kong' : preview.cityId === 'Q1865' ? 'Asia/Kuala_Lumpur' : world.cities[preview.cityId].timezone;
    assert.equal(preview.timezone, expectedZone, key+'/'+locale);
  }
});

test('all nine starters retain their creator URL and save restorable manual stops only', async () => {
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  assert.equal(recipes.length, 9);
  for (const {key, locale} of recipes) {
    const result = await readStarterTrip(key, locale, env, active);
    assert.equal(result.status, 'ready', key);
    const {preview} = result;
    const creator = await resolveGuideStarter(key, locale, env, active);
    assert.ok(creator, key);
    assert.equal(creator.href, '/'+(locale === 'zh-HK' ? 'zh-HK' : 'en')+
      '/studio/guides/new?starter='+key+'&lang='+locale);

    const attractions = preview.stops.map(stop => stop.title);
    const selections = [attractions, ...preview.directions.map(direction => [...attractions, direction])];
    for (const stops of selections) {
      const saved = await reviewStarterTripSave(preview, {
        title:preview.title, dayTitle:preview.dayTitle, stops, note:'', timezone:'UTC',
        startDate:'', identity:{id:key, ownerId:'guest-starter-owner'}
      }, async () => Response.json({ok:true}));
      assert.equal(saved.ok, true, key);
      const {draft} = saved;
      const savedStops = draft.days.flatMap(day => day.stops.map(stop => stop.title));
      assert.deepEqual(savedStops, stops, key);
      for (const direction of preview.directions) {
        assert.equal(savedStops.includes(direction), stops.includes(direction), key+' '+direction);
      }
      assert.equal(draft.origin, 'manual');
      assert.equal(draft.presentationLocale, locale === 'ja' ? 'ja' : undefined);
      assert.deepEqual(Object.keys(draft).sort(), ['days','id','origin','ownerId','pendingPhotos',...(locale === 'ja' ? ['presentationLocale'] : []),'purpose','startDate','timezone','title']);
      assert.deepEqual(restorableDeviceDrafts([structuredClone(draft)]), [draft], key);
    }
  }
});

test('starter-like manual drafts keep guide context through editing but never import it', () => {
  const saved = prepareManualTripDraft({
    title:'Nara rail route', timezone:'Asia/Tokyo', startDate:'', note:'',
    days:[{title:'1日目', stops:['興福寺', '薬師寺']}], guideContext
  }, {id:'nara-copy', ownerId:'guest-nara-owner'});
  const [restored] = restorableDeviceDrafts([structuredClone(saved)]);
  assert.ok(restored);
  let sequence = 0;
  const key = () => `edit-${++sequence}`;
  const editing = beginGuestTripEdit(restored, key);
  const day = editing.days[0];
  const moved = changeManualTripStructure(editing, {
    type:'moveStop', dayKey:day.editorKey, stopKey:day.stops[1].editorKey, direction:-1
  }, key);
  const snapshot = guestTripEditSnapshot(moved);
  assert.deepEqual(snapshot.days[0].stops.map(stop => stop.title), ['薬師寺', '興福寺']);
  assert.deepEqual(snapshot.guideContext, guideContext);
  assert.deepEqual(restorableDeviceDrafts([structuredClone(snapshot)]), [snapshot]);
  const preview = previewLocalImport(snapshot, snapshot.ownerId);
  assert.equal(preview.ok, true);
  assert.equal(Object.hasOwn(preview, 'guideContext'), false);
  assert.equal(Object.hasOwn(preview, 'tripIntent'), false);
  assert.equal(Object.hasOwn(preview.payload, 'guideContext'), false);
  assert.equal(Object.hasOwn(preview.payload, 'tripIntent'), false);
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

test('starter trip recheck accepts only three review fields and never writes storage', async t => {
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const calls = [];
  const placesRead = {path:'/rest/v1/places', method:'GET', city:null};
  const approvalsPath = '/rest/v1/kinnso_trip_destination_approvals';
  const confirmedReads = [placesRead, {path:approvalsPath, method:'GET', city:'eq.Q169134'}];
  let readApprovals = () => Response.json([{destination_id:guideContext.destinationId}]);
  let unavailable = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const target = new URL(url);
    calls.push({path:target.pathname, method:options?.method ?? 'GET', city:target.searchParams.get('city_qid')});
    if (target.pathname === approvalsPath) return readApprovals();
    if (unavailable) throw Error('offline');
    return active(target);
  });
  const {POST} = await import('../app/api/starter-trip/route.ts');
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  const {preview, input} = await naraSaveInput('private note');
  const body = {starter:nara.key, lang:nara.locale, digest:preview.digest};
  let json;
  const saved = await reviewStarterTripSave(preview, input, async (url, options) => {
    json = options.body;
    return Response.json({ok:true, guideContext});
  });
  assert.equal(saved.ok, true);
  assert.deepEqual(JSON.parse(json), body);

  async function check(raw, status, expected, reads) {
    calls.length = 0;
    const response = await POST(new Request('https://journeys.example/api/starter-trip', {
      method:'POST', headers:{'content-type':'application/json'}, body:raw
    }));
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), expected);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(response.headers.get('set-cookie'), null);
    assert.deepEqual(calls, reads);
  }

  await check(json, 200, {ok:true, guideContext}, confirmedReads);
  const invalid = {ok:false, code:'invalid'};
  for (const raw of [
    JSON.stringify({...body, note:'personal note'}),
    JSON.stringify({...body, itinerary:'edited itinerary'}),
    JSON.stringify({...body, cityId:guideContext.cityId}),
    JSON.stringify({...body, destinationId:guideContext.destinationId}),
    JSON.stringify({...body, guideContext}),
    json.slice(0, -1)+',"digest":"'+body.digest+'"}',
    json.slice(0, -1)+',"dig\\u0065st":"'+body.digest+'"}',
    JSON.stringify({starter:body.starter, lang:body.lang}),
    JSON.stringify({...body, digest:42}),
    JSON.stringify({...body, lang:'unsupported'}),
    'null', '[]', '{'
  ]) await check(raw, 400, invalid, []);

  const review = {ok:false, code:'route_needs_review'};
  const legacyDigest = createHash('sha256').update(JSON.stringify([
    nara.key, nara.locale, preview.stops.map(stop => stop.title), preview.directions,
    preview.articleUrl
  ]), 'utf8').digest('hex');
  await check(JSON.stringify({...body, digest:legacyDigest}), 409, review, [placesRead]);
  const article = bundledIndex(nara.locale).find(({reading}) => reading.id === nara.id).reading;
  const recipeTitle = nara.title;
  const articleTitle = article.title;
  try {
    // Simulate a revised reviewed article title in the recipe and bundled archive.
    nara.title = article.title = articleTitle+'（更新）';
    const changed = await readStarterTrip(nara.key, nara.locale, env, active);
    assert.equal(changed.status, 'ready');
    assert.equal(changed.preview.articleTitle, article.title);
    assert.equal(changed.preview.note, '出典: '+article.title+'\n'+preview.articleUrl);
    assert.deepEqual(changed.preview.stops, preview.stops);
    assert.deepEqual(changed.preview.directions, preview.directions);
    assert.equal(changed.preview.articleUrl, preview.articleUrl);
    assert.notEqual(changed.preview.digest, body.digest);
    await check(json, 409, review, [placesRead]);
    await check(JSON.stringify({...body, digest:changed.preview.digest}), 200, {ok:true, guideContext}, confirmedReads);
  } finally {
    nara.title = recipeTitle;
    article.title = articleTitle;
  }
  await check(JSON.stringify({...body, digest:'0'.repeat(64)}), 409, review, [placesRead]);
  await check(JSON.stringify({...body, starter:'unknown'}), 409, review, []);

  readApprovals = () => Response.json([{destination_id:'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'}]);
  await check(json, 200, {ok:true, guideContext:{
    cityId:'Q169134', destinationId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  }}, confirmedReads);
  readApprovals = () => Response.json([]);
  await check(json, 200, {ok:true, guideContext:null}, confirmedReads);
  readApprovals = () => Response.json([
    {destination_id:guideContext.destinationId}, {destination_id:'33333333-3333-4333-8333-333333333333'}
  ]);
  await check(json, 200, {ok:true, guideContext:null}, confirmedReads);
  readApprovals = () => { throw Error('offline'); };
  await check(json, 200, {ok:true, guideContext:null}, confirmedReads);

  unavailable = true;
  await check(json, 503, {ok:false, code:'unavailable'}, [placesRead]);
});

async function naraSaveInput(note = '') {
  const result = await readStarterTrip(nara.key, nara.locale, env, active);
  assert.equal(result.status, 'ready');
  const {preview} = result;
  return {preview, input: {
    title:preview.title, dayTitle:preview.dayTitle, stops:preview.stops.map(stop => stop.title),
    note, timezone:'Asia/Tokyo', startDate:'', identity:{id:'nara-copy', ownerId:'guest-nara-owner'}
  }};
}

test('starter saves only assign reviewed Places to titles unique on both sides', async () => {
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  const {preview, input} = await naraSaveInput();
  const [first, second] = preview.stops;
  async function save(stops, reviewed = preview) {
    const saved = await reviewStarterTripSave(reviewed, {...input, stops}, async () => Response.json({ok:true}));
    assert.equal(saved.ok, true);
    return saved.draft.days[0].stops;
  }
  const reordered = await save([second.title, first.title]);
  assert.deepEqual(reordered.map(stop => stop.placeId), [...nara.placeIds].reverse());
  const edited = await save([first.title+' edited', ' '+second.title+' ', 'New stop']);
  assert.equal(edited[1].placeId, second.placeId);
  assert.equal(Object.hasOwn(edited[0], 'placeId'), false);
  assert.equal(Object.hasOwn(edited[2], 'placeId'), false);
  const duplicated = await save([first.title, ' '+first.title, second.title]);
  assert.deepEqual(duplicated.map(stop => Object.hasOwn(stop, 'placeId')), [false, false, true]);
  const ambiguous = await save([first.title], {...preview, stops:[first, {...second, title:first.title+' '}]});
  assert.equal(Object.hasOwn(ambiguous[0], 'placeId'), false);
});

test('starter trip local save keeps reviewed attractions, credit and private edits in a manual draft', async () => {
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  const {preview, input} = await naraSaveInput('My private note');
  const requests = [];
  const result = await reviewStarterTripSave(preview, input, async (url, options) => {
    requests.push({url, method:options.method, body:JSON.parse(options.body)});
    return Response.json({ok:true});
  });
  assert.deepEqual(requests, [{url:'/api/starter-trip', method:'POST',
    body:{starter:nara.key, lang:'ja', digest:preview.digest}}]);
  assert.equal(result.ok, true);
  const {draft} = result;
  assert.equal(draft.presentationLocale, 'ja');
  assert.deepEqual(Object.keys(draft).sort(), ['days','id','origin','ownerId','pendingPhotos','presentationLocale','purpose','startDate','timezone','title']);
  assert.equal(draft.origin, 'manual');
  assert.equal(draft.id, 'nara-copy');
  assert.equal(draft.ownerId, 'guest-nara-owner');
  assert.equal(draft.title, preview.title);
  assert.equal(draft.startDate, null);
  assert.equal(draft.timezone, 'Asia/Tokyo');
  assert.equal(draft.days.length, 1);
  assert.equal(draft.days[0].title, '1日目');
  assert.deepEqual(draft.days[0].stops.map(stop => stop.title), ['興福寺', '薬師寺']);
  assert.equal(draft.days[0].stops[0].travellerNote, preview.note+'\n\nMy private note');
  assert.equal(draft.days[0].stops[1].travellerNote, '');
});

test('starter trip local save restores the confirmed guide context on the manual draft', async () => {
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  const {preview, input} = await naraSaveInput('My private note');
  const requests = [];
  const result = await reviewStarterTripSave(preview, input, async (url, options) => {
    requests.push({url, method:options.method, body:JSON.parse(options.body)});
    return Response.json({ok:true, guideContext});
  });
  assert.deepEqual(requests, [{url:'/api/starter-trip', method:'POST',
    body:{starter:nara.key, lang:'ja', digest:preview.digest}}]);
  assert.equal(result.ok, true);
  const {draft} = result;
  assert.equal(draft.origin, 'manual');
  assert.deepEqual(draft.guideContext, guideContext);
  assert.equal(Object.hasOwn(draft, 'tripIntent'), false);
  assert.equal(Object.hasOwn(draft, 'destinationId'), false);
  assert.deepEqual(restorableDeviceDrafts([structuredClone(draft)]), [draft]);
});

test('starter trip local save keeps the itinerary when guide context is null or malformed', async () => {
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  const {preview, input} = await naraSaveInput();
  for (const context of [null, {...guideContext, destinationId:'invalid'}]) {
    const result = await reviewStarterTripSave(preview, input, async () => Response.json({ok:true, guideContext:context}));
    assert.equal(result.ok, true);
    assert.equal(Object.hasOwn(result.draft, 'guideContext'), false);
    assert.deepEqual(result.draft.days[0].stops.map(stop => stop.title), ['興福寺', '薬師寺']);
  }
});

test('starter trip local save preserves edited itinerary text on a successful recheck', async () => {
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  const {preview, input} = await naraSaveInput();
  const result = await reviewStarterTripSave(preview, {...input, title:'My trip', dayTitle:'My day',
    stops:['薬師寺', '近鉄奈良駅'], startDate:'2026-12-20'}, async () => Response.json({ok:true}));
  assert.equal(result.ok, true);
  assert.equal(Object.hasOwn(result.draft, 'guideContext'), false);
  assert.equal(result.draft.title, 'My trip');
  assert.equal(result.draft.days[0].title, 'My day');
  assert.equal(result.draft.startDate, '2026-12-20');
  assert.deepEqual(result.draft.days[0].stops.map(stop => stop.title), ['薬師寺', '近鉄奈良駅']);
  assert.equal(result.draft.days[0].stops[0].travellerNote, preview.note);
});

for (const [status, code] of [[409, 'route_needs_review'], [503, 'unavailable']]) {
  test('starter trip local save skips manual preparation on '+status, async () => {
    const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
    const {preview, input} = await naraSaveInput();
    let prepared = 0;
    Object.defineProperty(input, 'identity', {get() { prepared++; throw Error('Unexpected manual preparation'); }});
    const result = await reviewStarterTripSave(preview, input, async () => Response.json({ok:false, code}, {status}));
    assert.deepEqual(result, {ok:false, code});
    assert.equal(prepared, 0);
  });
}

test('starter trip local save treats a failed request as unavailable', async () => {
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  const {preview, input} = await naraSaveInput();
  assert.deepEqual(await reviewStarterTripSave(preview, input, async () => { throw Error('offline'); }),
    {ok:false, code:'unavailable'});
});

test('starter trip local save rejects overlong notes after rechecking', async () => {
  const {reviewStarterTripSave} = await import('../lib/studio/starter-trip-save.ts');
  const {preview, input} = await naraSaveInput('x'.repeat(4001));
  for (const note of [input.note, 'x'.repeat(4000-preview.note.length-1)]) {
    let rechecks = 0;
    const result = await reviewStarterTripSave(preview, {...input, note}, async () => {
      rechecks++;
      return Response.json({ok:true});
    });
    assert.equal(rechecks, 1);
    assert.deepEqual(result, {ok:false, code:'invalid'});
  }
});

 test('device presentation survives edits and invalid values are ignored', () => {
 const base = prepareManualTripDraft({title:'Nara',timezone:'Asia/Tokyo',startDate:'',note:'',days:[{title:'Day 1',stops:['Temple']}]},{id:'existing',ownerId:'guest-owner'});
 assert.deepEqual(restorableDeviceDrafts([base]),[base]);
 assert.deepEqual(restorableDeviceDrafts([{...base,presentationLocale:'fr'}]),[base]);
 const japanese = {...base,presentationLocale:'ja'};
 assert.deepEqual(restorableDeviceDrafts([japanese]),[japanese]);
 assert.equal(previewLocalImport(japanese,japanese.ownerId).payload.presentationLocale,undefined);
 });
