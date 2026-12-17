import assert from 'node:assert/strict';
import test from 'node:test';
import data from '../lib/editorial/archive-data.json' with {type:'json'};
import world from '../lib/places/world-data.json' with {type:'json'};
import {readingsForCity,searchReadings,cityForPlace} from '../lib/editorial/archive.ts';
import {publicLanguages} from '../lib/seo/public-language.ts';
import {searchCatalog} from '../lib/agent-connect/catalog.ts';
import {heldArticle, referencesFor} from '../lib/agent-connect/references.ts';

const city='Q1490';
const withArchive={KINNSO_PUBLIC_DISCOVERY_ENABLED:'true'};
const noNetwork=()=>{throw new Error('Archive search contacted a remote service');};

test('published directory has one title, language, date and original URL per listing, no full text or withdrawn pages',t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date(data.checkedOn+'T12:00:00Z')});
  assert.equal(data.version,1);
  let total=0;
  const byCity=new Set(world.places.map(p=>p.cityId));
  for(const locale of publicLanguages){
    const rows=searchReadings(locale,'',{});
    assert(rows.length>=900);
    assert.equal(rows.length,data.languages[locale].length);
    assert.equal(new Set(rows.map(r=>r.url)).size,rows.length);
    assert.deepEqual(rows.map(r=>r.date),rows.map(r=>r.date).sort().reverse());
    for(const row of rows) {
      assert.equal(row.locale,locale);
      assert.equal(row.url,'https://www.kinnso.ai/'+locale.toLowerCase()+'/articles/'+row.id);
      assert.equal(row.url.length<=180,true);
      assert.match(row.id,/^(destinations|dining|shopping)\/[A-Za-z0-9_-]+$/);
      assert(!row.url.includes(heldArticle.slug));
      assert.equal(row.title,row.title.trim());
      assert(row.title.length>0&&row.date<=data.checkedOn);
      assert(!/[<>\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(row.title));
      assert(row.cityIds.every(id=>byCity.has(id)));
      assert.deepEqual(Object.keys(row).sort(),['category','cityIds','date','id','locale','title','url']);
    }
    total+=rows.length;
  }
  assert(total>7000);
});

test('multilingual city associations and queries are stable, with no fallback to another language',()=>{
  assert.equal(cityForPlace(world.places.find(p=>p.qid==='Q183536').id),city);
  assert.equal(cityForPlace('bad'),undefined);
  for(const locale of publicLanguages) {
    const rows=readingsForCity(city,locale,{});
    assert(rows.length>0);
    const matched=new Set(searchReadings(locale,'Tokyo',{}).map(r=>r.url));
    assert(rows.every(r=>r.locale===locale&&matched.has(r.url)));
    assert.equal(searchReadings(locale,'\u0001',{}).length,0);
  }
  assert.deepEqual(readingsForCity('Q0','en',{}),[]);
  assert.deepEqual(searchReadings('other','',{}),[]);
  assert.deepEqual(searchReadings('en',' ',{KINNSO_ARCHIVE_WITHDRAWALS:'[1]'}),[]);
});

test('pilot source holds apply consistently before the result limit, including references used for places', async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-13T01:00:00Z')});
  for(const pilot of referencesFor('en').articles) for(const locale of publicLanguages){
    const id='destinations/'+pilot.slug;
    const q={locale,q:pilot.slug,limit:1};
    const link='https://www.kinnso.ai/'+locale.toLowerCase()+'/articles/'+id;
    assert.equal((await searchCatalog('articles',q,withArchive,noNetwork)).items[0]?.url,link);
    for(const [config,hidden] of [
      [{KINNSO_ARCHIVE_WITHDRAWALS:JSON.stringify([id])},true],
      [{KINNSO_ARCHIVE_WITHDRAWALS:JSON.stringify([id+':zh-hk'])},locale==='zh-HK'],
      [{KINNSO_AGENT_WITHDRAWALS:JSON.stringify([pilot.id+':en'])},locale==='en'],
    ]){
      const env={...withArchive,...config};
      assert.equal(searchReadings(locale,'',env).some(row=>row.url===link),!hidden);
      assert(searchReadings(locale,'',env).length>800);
      assert.equal((await searchCatalog('articles',q,env,noNetwork)).items.some(row=>row.url===link),!hidden);
      for(const kind of ['articles','places']){
        const r=await searchCatalog(kind,{locale,q:'',limit:10},env,noNetwork);
        assert.equal(r.items.some(row=>row.sourceUrl===link),!hidden);
      }
    }
  }
});

test('exact slugs outrank newer partial matches before UI and tool limits, but respect withdrawals',async()=>{
  for(const slug of ['vietnam-travel-guide','seoul-must-visit-guide']){
    const locale='en', id='destinations/'+slug;
    const result=searchReadings(locale,slug,{});
    assert.equal(result[0].id,id);
    const args={locale,q:slug,limit:1};
    const article=(await searchCatalog('articles',args,withArchive,noNetwork)).items[0];
    assert.equal(article.url,result[0].url);
    const env={...withArchive,KINNSO_ARCHIVE_WITHDRAWALS:JSON.stringify([id])};
    assert(!searchReadings(locale,slug,env).some(x=>x.id===id));
    assert(!(await searchCatalog('articles',args,env,noNetwork)).items.some(x=>x.url===article.url));
  }
});

test('approved discovery wave source articles are retrievable in target locales and obey withdrawals', async () => {
  for (const [locale, id, q] of [
    ['zh-HK', 'destinations/hong-kong-travel-guide', 'hong-kong-travel-guide'],
    ['ja', 'destinations/nara-things-to-do', 'nara-things-to-do'],
    ['ja', 'destinations/kj-tips-travel-malaysia-kuala-lumpur-must-go-info', 'kuala-lumpur-must-go-info'],
  ]) {
    const language = locale.toLowerCase();
    const expected = 'https://www.kinnso.ai/' + language + '/articles/' + id;
    const args = {locale, q, limit: 5};
    const result = await searchCatalog('articles', args, withArchive, noNetwork);
    assert.equal(result.items.find(item => item.sourceUrl === expected)?.language, language, expected);

    const hidden = await searchCatalog('articles', args, {
      ...withArchive,
      KINNSO_ARCHIVE_WITHDRAWALS: JSON.stringify([id + ':' + language]),
    }, noNetwork);
    assert.equal(hidden.status, 'ready', expected);
    assert.equal(hidden.items.some(item => item.sourceUrl === expected), false, expected);
  }
});

test('emergency holds apply to listings, city results and the public agent, with stable language scopes', async()=>{
  const known=new Set(referencesFor('en').articles.map(r=>r.slug));
  const item=readingsForCity(city,'en',{}).find(r=>!known.has(r.id.split('/')[1]));
  assert(item);
  const match=item.id.split('/')[1];
  const env={...withArchive,KINNSO_ARCHIVE_WITHDRAWALS:JSON.stringify([item.id+':en'])};
  assert(!readingsForCity(city,'en',env).some(row=>row.url===item.url));
  assert(!searchReadings('en',match,env).some(row=>row.url===item.url));
  assert.deepEqual(searchReadings('en',match,{KINNSO_AGENT_WITHDRAWALS:'["77777"]'}),[]);
  for(const [flags,visible] of [[env,false],[withArchive,true],[{},false]]){
    const r=await searchCatalog('articles',{q:match,locale:'en',limit:10},flags,noNetwork);
    assert.equal(r.items.some(row=>row.url===item.url&&row.sourceUrl===item.url),visible);
  }
});
