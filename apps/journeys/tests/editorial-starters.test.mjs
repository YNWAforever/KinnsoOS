import assert from 'node:assert/strict';
import {test} from 'node:test';
import recipes from '../lib/editorial/starters.json' with {type:'json'};
import inventory from '../lib/places/world-data.json' with {type:'json'};
import {archiveHolds, isReferenceHeld} from '../lib/agent-connect/references.ts';
import {readArchive} from '../lib/editorial/archive.ts';
import {publicStarters, resolveGuideStarter} from '../lib/editorial/starters.ts';

const origin = 'https://test.supabase.co';
const env = {KINNSO_SUPABASE_URL:origin, KINNSO_LEGACY_AUTH_ORIGIN:origin,
  KINNSO_APPROVED_SUPABASE_ORIGIN:origin, KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
const active = async url => {
  const ids = url.searchParams.get('id');
  assert.equal(url.pathname, '/rest/v1/places');
  return Response.json(inventory.places.filter(p => ids.includes(p.id))
    .map(p => ({id:p.id, status:'active', provider_place_id:'wikidata:'+p.qid})).reverse());
};

test('six curated editions use original canonicals, approved language, ordered stops and current source titles', async () => {
  assert.equal(new Set(recipes.map(r => r.key + r.locale)).size, 6);
  for (const row of recipes) {
    const {key, locale, id, placeIds} = row;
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
    assert.equal(await resolveGuideStarter(key, 'ja', env), null);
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
