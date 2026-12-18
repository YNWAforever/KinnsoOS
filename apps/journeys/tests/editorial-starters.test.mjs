import assert from 'node:assert/strict';
import {test} from 'node:test';
import sourceArchive from '../lib/editorial/archive-data.json' with {type:'json'};
import recipes from '../lib/editorial/starters.json' with {type:'json'};
import inventory from '../lib/places/world-data.json' with {type:'json'};
import {archiveHolds, isReferenceHeld} from '../lib/agent-connect/references.ts';
import {readArchive} from '../lib/editorial/archive.ts';
import {publicStarters, readStarterInventory, resolveGuideStarter} from '../lib/editorial/starters.ts';

const waveRecipes = [
  {
    "key": "west-kowloon-two-museums",
    "locale": "zh-HK",
    "id": "destinations/hong-kong-travel-guide",
    "original": "【香港旅遊攻略2026】經典地標到西九藝文秘境，最新必訪景點與打卡拍攝全指南",
    "title": "西九兩館散步：M+ 與香港故宮文化博物館",
    "route": "西九文化區：M+ → 香港故宮文化博物館",
    "placeIds": [
      "9de4a093-653a-5cf6-be54-fa1740af4453",
      "b66f17ec-0b4b-5c43-abeb-56820f8ba766"
    ]
  },
  {
    "key": "nara-kofukuji-yakushiji-rail",
    "locale": "ja",
    "id": "destinations/nara-things-to-do",
    "original": "【2026年日本奈良】ただ鹿を餌付けするだけじゃない！奈良の深い観光スポット完全ガイド、世界遺産、レトロな街並み、美しい宿泊施設のおすすめ",
    "title": "興福寺と薬師寺をめぐる奈良の寺院散策",
    "route": "興福寺 → 近鉄奈良駅 → 大和西大寺駅 → 西ノ京駅 → 薬師寺",
    "directions": ["近鉄奈良駅", "大和西大寺駅", "西ノ京駅"],
    "placeIds": [
      "7e24b7e1-9c92-5fb2-a6f5-1b4f13073d19",
      "bfcdc1aa-cc47-57db-84e4-c09672300509"
    ]
  },
  {
    "key": "kuala-lumpur-klcc-merdeka-route",
    "locale": "ja",
    "id": "destinations/kj-tips-travel-malaysia-kuala-lumpur-must-go-info",
    "original": "クアラルンプールを発見:あなたの無料旅行の冒険のための7つの見逃せないアトラクション!便利な交通機関のヒント付き",
    "title": "KLCCからムルデカ広場・国立モスクへ",
    "route": "KLCC・ペトロナスタワー → ムルデカ・スクエア → マスジッド・ネガラ",
    "placeIds": [
      "c83642ad-fd72-5094-9957-3bebd2bbf911",
      "8ed4b8e5-fad8-5734-8d0b-24de9cbb5ffd",
      "809277e4-bbbf-5f40-8e37-51f7722c2786"
    ]
  }
];

const origin = 'https://test.supabase.co';
const env = {KINNSO_SUPABASE_URL:origin, KINNSO_LEGACY_AUTH_ORIGIN:origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN:origin, KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
const active = async url => {
  const ids = url.searchParams.get('id');
  assert.equal(url.pathname, '/rest/v1/places');
  return Response.json(inventory.places.filter(p => ids.includes(p.id))
    .map(p => ({id:p.id, status:'active', provider_place_id:'wikidata:'+p.qid})).reverse());
};

test('curated editions use original canonicals, approved language, ordered stops and current source titles', async () => {
  for (const approved of waveRecipes) {
    const row = recipes.find(({key, locale}) => key === approved.key && locale === approved.locale);
    assert.deepEqual(row, approved, 'Approved starter missing or changed: '+approved.key+'/'+approved.locale);
  }
  const expectedTotal = 6 + 3;
  assert.equal(recipes.length, expectedTotal);
  assert.equal(new Set(recipes.map(r => r.key + '/' + r.locale)).size, expectedTotal);
  for (const recipe of recipes) {
    const {key, locale, id, placeIds} = recipe;
    // The archive search projects the localized display title over the source title.
    const source = sourceArchive.languages[locale].find(([category, slug]) => category+'/'+slug === id);
    assert.equal(source?.[2], recipe.original);
    const archive = await readArchive(locale, env);
    const slug = id.split('/')[1];
    const hits = archive.search(slug);
    assert.equal(hits[0].id, id);
    assert.equal(hits[0].title, recipe.title);
    assert.ok(archive.search(recipe.route).some(item => item.id === id));
    assert.equal(hits[0].url, 'https://www.kinnso.ai/'+locale.toLowerCase()+'/articles/'+id);
    const valid = await readStarterInventory(locale, {articles:hits, placeId:placeIds[1], key}, env, active);
    assert.equal(valid.status, 'ready');
    assert.deepEqual(valid.items[0].stops.map(p => p.id), recipe.placeIds)
    const [plan] = await publicStarters(locale, hits, placeIds[1], env, active);
    assert.deepEqual(plan, valid.items[0]);
    assert.equal(plan.href, '/'+(locale === 'zh-HK' ? locale : 'en')+'/studio/guides/new?starter='+key+'&lang='+locale);
    for (const stop of plan.stops) {
      assert.equal(stop.url, '/'+locale+'/places/'+stop.slug);
      assert.equal(stop.language, locale);
      assert.ok(inventory.cities[stop.cityId].names[locale]);
      assert.equal(stop.city, inventory.cities[stop.cityId].names[locale]);
    }
    assert.deepEqual(await resolveGuideStarter(key, locale, env, active), plan);
    assert.equal(await resolveGuideStarter(key, locale, {...env, KINNSO_ARCHIVE_WITHDRAWALS:JSON.stringify([id])}), null);
    const wrongLocale = locale === 'ja' ? 'en' : 'ja';
    assert.equal(await resolveGuideStarter(key, wrongLocale, env), null);
  }
});

test('the alternate listing and canonical both withdraw the scoped article', async () => {
  const aliases = ['dining','destinations'].map(category => category+'/tips-fnb-japan-711-must-buy');
  for (const id of aliases) {
    const value = JSON.stringify([id+':zh-tw']);
    const holds = archiveHolds(value);
    for (const alias of aliases) {
      assert(isReferenceHeld(holds, alias, 'zh-tw'));
      assert(!isReferenceHeld(holds, alias, 'zh-hk'));
    }
    const settings = {...env, KINNSO_ARCHIVE_WITHDRAWALS:value};
    assert.equal(await resolveGuideStarter('ueno-seven', 'zh-tw', settings), null);
    assert.ok(await resolveGuideStarter('ueno-seven', 'zh-HK', settings, active));
  }
});

test('a changed, missing, hidden or mismatched source or place removes the route', async () => {
  const {key, locale} = recipes[0];
  const {article} = await resolveGuideStarter(key, locale, env, active);
  for (const rows of [[], [{...article, url:'https://example.org/'}], [{...article, title:'Replaced'}],
    [{...article, cityIds:[]}], [{...article, locale:'en'}], [{...article, newsroom:'original'}]]) {
    assert.deepEqual(await publicStarters(locale, rows, undefined, env, active), []);
  }
  const partial = async url => Response.json((await (await active(url)).json()).slice(0,1));
  assert.deepEqual(await publicStarters(locale, [article], undefined, env, partial), []);
  assert.deepEqual(await publicStarters(locale, [article], undefined, env, async()=>{throw Error();}), []);
  assert.equal(await resolveGuideStarter('__proto__', locale, env), null);
});

test('two associated cities still reject a mixed route', async () => {
  const {key, locale, placeIds} = waveRecipes.find(row => row.locale === 'ja');
  const {article} = await resolveGuideStarter(key, locale, env, active);
  const second = inventory.places.find(p => p.id === placeIds[1]);
  const originalCity = second.cityId;
  const secondCity = 'Q1490';
  assert.ok(inventory.cities[secondCity].names[locale]);
  const articles = [{...article, cityIds:[...article.cityIds, secondCity]}];
  second.cityId = secondCity;
  try {
    const mixed = await readStarterInventory(locale, {articles, key}, env, active);
    assert.deepEqual(mixed, {status: 'ready', items: []})
  } finally {
    second.cityId = originalCity;
  }
});

test('inventory distinguishes a Places outage from an explicitly empty article scope', async () => {
  const failRead = async () => { throw Error('offline'); };
  const offline = await readStarterInventory('ja', {}, env, failRead);
  assert.deepEqual(offline, {status: 'unavailable', items: []})
  assert.deepEqual(await readStarterInventory('ja', {articles:[]}, env, failRead), {status:'ready', items:[]});
  assert.deepEqual(await publicStarters('ja', [], undefined, env, active), [])
});

test('Japanese city and stop labels must exist in the exact locale', async () => {
  const {key, locale, placeIds} = waveRecipes.find(row => row.locale === 'ja');
  const place = inventory.places.find(p => p.id === placeIds[0]);
  const city = inventory.cities[place.cityId];
  for (const {names} of [city, place]) {
    const label = names[locale];
    delete names[locale];
    try {
      assert.equal(await resolveGuideStarter(key, locale, env, active), null);
    } finally {
      names[locale] = label;
    }
  }
});

test('one inventory read batches exact IDs and retains reviewed recipe order', async () => {
  const expected = recipes.filter(recipe => recipe.locale === 'zh-HK');
  const ids = [...new Set(expected.flatMap(recipe => recipe.placeIds))];
  const reads = [];
  const result = await readStarterInventory('zh-HK', {}, env, async url => {
    reads.push(url.searchParams.get('id'));
    return active(url);
  });
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.items.map(({key}) => key), expected.map(({key}) => key));
  assert.deepEqual(reads, ['in.('+ids.join(',')+')']);
});
