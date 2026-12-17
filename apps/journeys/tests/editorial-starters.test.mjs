import assert from 'node:assert/strict';
import {test} from 'node:test';
import sourceArchive from '../lib/editorial/archive-data.json' with {type:'json'};
import recipes from '../lib/editorial/starters.json' with {type:'json'};
import inventory from '../lib/places/world-data.json' with {type:'json'};
import {archiveHolds, isReferenceHeld} from '../lib/agent-connect/references.ts';
import {readArchive} from '../lib/editorial/archive.ts';
import {publicStarters, resolveGuideStarter} from '../lib/editorial/starters.ts';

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
  for (const row of recipes) {
    const {key, locale, id, placeIds} = row;
    // The archive search projects the localized display title over the source title.
    const source = sourceArchive.languages[locale].find(([category, slug]) => category+'/'+slug === id);
    assert.equal(source?.[2], row.original);
    const archive = await readArchive(locale, env);
    const slug = id.split('/')[1];
    const hits = archive.search(slug);
    assert.equal(hits[0].id, id);
    assert.equal(hits[0].title, row.title);
    assert.ok(archive.search(row.route).some(item => item.id === id));
    assert.equal(hits[0].url, 'https://www.kinnso.ai/'+locale.toLowerCase()+'/articles/'+id);
    const [plan] = await publicStarters(locale, hits, placeIds[1], env, active);
    assert.deepEqual(plan.stops.map(s => s.id), placeIds);
    assert.equal(plan.href, '/'+(locale === 'zh-HK' ? locale : 'en')+'/studio/guides/new?starter='+key+'&lang='+locale);
    for (const stop of plan.stops) assert.equal(stop.url, '/'+locale+'/places/'+stop.slug);
    assert.deepEqual((await resolveGuideStarter(key, locale, env)).article, hits[0]);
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
    assert.ok(await resolveGuideStarter('ueno-seven', 'zh-HK', settings));
  }
});

test('a changed, missing, hidden or mismatched source or place removes the route', async () => {
  const {key, locale} = recipes[0];
  const {article} = await resolveGuideStarter(key, locale, env);
  for (const rows of [[], [{...article, url:'https://example.org/'}], [{...article, title:'Replaced'}],
    [{...article, cityIds:[]}], [{...article, locale:'en'}]]) {
    assert.deepEqual(await publicStarters(locale, rows, undefined, env, active), []);
  }
  const partial = async url => Response.json((await (await active(url)).json()).slice(0,1));
  assert.deepEqual(await publicStarters(locale, [article], undefined, env, partial), []);
  assert.deepEqual(await publicStarters(locale, [article], undefined, env, async()=>{throw Error();}), []);
  assert.equal(await resolveGuideStarter('__proto__', locale, env), null);
});
