import assert from 'node:assert/strict';
import test from 'node:test';
import raw from '../lib/places/world-data.json' with {type:'json'};
import {readWorldPlace, searchWorldPlaces, parseWorldQuery} from '../lib/places/world.ts';
import {publicLanguages} from '../lib/seo/public-language.ts';
import {searchCatalog as publicCatalogSearch} from '../lib/agent-connect/catalog.ts';

const env={KINNSO_SUPABASE_URL:'https://approved.supabase.co',KINNSO_APPROVED_SUPABASE_ORIGIN:'https://approved.supabase.co',
  KINNSO_LEGACY_AUTH_ORIGIN:'https://approved.supabase.co',KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_local',
  KINNSO_WORLD_PLACES_ENABLED:'true'};
const active=raw.places.map(p=>({id:p.id,provider_place_id:'wikidata:'+p.qid,status:'active'}));
function reader(rows=active){
  return async (value,init)=>{
    const url=new URL(value);
    assert.equal(url.origin,env.KINNSO_SUPABASE_URL);
    assert.equal(url.pathname,'/rest/v1/places');
    assert.equal(url.searchParams.get('status'),'eq.active');
    assert.equal(url.searchParams.get('provider'),'eq.manual');
    assert.equal(url.searchParams.get('select'),'id,provider_place_id,status');
    assert.equal(init.cache,'no-store');
    assert.equal(init.headers.apikey,env.KINNSO_SUPABASE_PUBLISHABLE_KEY);
    const filter=url.searchParams.get('id');
    assert.match(filter,/^in\.\([0-9a-f,-]+\)$/);
    const ids=new Set(filter.slice(4,-1).split(','));
    assert(url.href.length<=2048);
    assert(ids.size<=45 && Array.from(ids).every(id=>active.some(p=>p.id===id)));
    return Response.json(rows.filter(row=>ids.has(row.id)));
  };
}
const search=(q={},rows)=>searchWorldPlaces({locale:'en',...q},env,reader(rows));

test('world data has unique, stable records linked to the selected cities and referenced sources',async()=>{
  assert.equal(raw.places.length,180);
  assert.equal(Object.keys(raw.cities).length,71);
  assert.equal(new Set(raw.places.map(p=>p.id)).size,raw.places.length);
  assert.equal(new Set(raw.places.map(p=>p.qid)).size,raw.places.length);
  const countries=new Set(),regions=new Set();
  for(const p of raw.places){
    assert.match(p.id,/^[0-9a-f-]{36}$/);assert.match(p.qid,/^Q[1-9]\d+$/);
    const c=raw.cities[p.cityId]; assert(c);
    assert(p.revision>0 && c.revision>0);
    assert(p.names.en && p.names['zh-HK']&&p.names['zh-tw']&&p.names['zh-cn']);
    assert(Math.abs(p.lat)<=90 &&Math.abs(p.lng)<=180);
    new Intl.DateTimeFormat('en',{timeZone:c.timezone});
    countries.add(c.countryCode);regions.add(c.region);
  }
  assert.equal(countries.size,50);assert.equal(regions.size,6);
  const first=await search();assert.equal(first.total,180);assert.equal(first.items.length,12);
  const second=await search({page:2});assert(second.hasMore);
  assert(!first.items.some(p=>second.items.some(r=>r.id===p.id)));
});

test('seven languages can search by native or English city and inspect a uniquely sourced place',async()=>{
  for(const lang of publicLanguages){
    const result=await search({locale:lang,q:'Eiffel Tower'});
    assert.equal(result.status,'ready');const one=result.items[0];
    assert.equal(one.slug,'q243');assert.equal(one.countryCode,'FR');assert.equal(one.timezone,'Europe/Paris');
    assert.equal(one.url,'/'+lang+'/places/q243');
    assert.equal(one.sourceUrl,'https://www.wikidata.org/wiki/Q243');
    assert.deepEqual(await readWorldPlace(one.slug,lang,env,reader()),one);
  }
  for(const [q,slug] of [['京都','kyoto'],['東京鐵塔','q183536'],['艾菲爾鐵塔','q243'],['Tour Eiffel','q243'],['Reykjavik','reykjavík']]){
    const r=await search({q});assert(r.items.some(p=>p.slug===slug||p.city.toLowerCase()===slug),q);
  }
  assert((await search({region:'africa',category:'historic'})).items.every(p=>p.region==='africa'&&p.category==='historic'));
  assert.equal((await search({q:'Paris',region:'asia'})).total,0);
});

test('inactive, mismatched or unrecognized records never resolve and outages are explicit',async()=>{
  const known=active.find(row=>row.provider_place_id==='wikidata:Q243');
  for(const rows of [[],[{...known,status:'hidden'}],[{...known,provider_place_id:'wikidata:Q1'}],[{...known,id:active[0].id}]]){
    const q=await search({ids:[known.id]},rows);assert.deepEqual(q.items,[]);
    assert.equal(await readWorldPlace('q243','en',env,reader(rows)),null);
  }
  assert.equal((await searchWorldPlaces({locale:'en'},env,async()=>Response.json([],{status:503}))).status,'unavailable');
  assert.equal((await searchWorldPlaces({locale:'en'},{},reader())).status,'unavailable');
  assert.equal(await readWorldPlace('../wrong','en',env,reader()),null);
  assert.deepEqual((await search({ids:[active[2].id,active[1].id]})).items.map(p=>p.id),[active[2].id,active[1].id]);
});

test('country search honors full names, short names and exact country aliases',async()=>{
  for(const [locale,q,code] of [['en','USA','US'],['en','United States','US'],['en','United Kingdom','GB'],
    ['ja','イギリス','GB'],['ko','대한민국','KR'],['th','สหรัฐอเมริกา','US'],['zh-HK','美國','US']]){
    const r=await search({locale,q});
    assert(r.items.length>0 && r.items.every(p=>p.countryCode===code),q);
    const agent=await publicCatalogSearch('places',{locale,q,limit:5},env,reader());
    assert(agent.items.some(i=>i.sourceUrl===r.items[0].sourceUrl),q);
  }
});

test('visibility reads are limited to reviewed IDs even alongside unrelated rows',async()=>{
  const extra=Array.from({length:1000},(_,n)=>({id:'public-'+n,provider_place_id:'wikidata:Q'+n,status:'active'}));
  const r=await search({},[...extra,...active]);
  assert.equal(r.total,180);
});

test('invalid filters, excessive requests and mixed selection modes are rejected',()=>{
  for (const q of ['q=%FF','q=%C3%28','limit=25','page=0','region=unknown','category=nope','q=a&q=b','locale=fr','id=abc','ids='+active[0].id+'&q=hello',
    'q='+ 'x'.repeat(121),'ids='+active.slice(0,41).map(i=>i.id).join(','),'sort=private']){
    assert.equal(parseWorldQuery(new URLSearchParams(q)),null,q);
  }
  assert.equal(parseWorldQuery(new URLSearchParams('locale=zh-hk')).locale,'zh-HK');
});

test('agent search augments editorial results only with active, public, attributable library rows',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-13T00:00:00Z')});
  const r=await publicCatalogSearch('places',{locale:'en',q:'Eiffel Tower',limit:3},env,reader());
  assert.equal(r.items[0].url,'https://kinnso-os.vercel.app/en/places/q243');
  assert.equal(r.items[0].sourceUrl,'https://www.wikidata.org/wiki/Q243');
  assert.equal(r.items[0].attribution,'Wikidata · CC0');
  assert.deepEqual((await publicCatalogSearch('places',{locale:'en',q:'Eiffel Tower',limit:3},env,reader([]))).items,[]);
  const fallback=await publicCatalogSearch('places',{locale:'zh-HK',q:'西九',limit:5},env,async()=>Response.json([],{status:503}));
  assert.equal(fallback.status,'partial');assert(fallback.items.length>0);
  const held=await publicCatalogSearch('places',{locale:'en',q:'Maokong',limit:5},{...env,KINNSO_AGENT_WITHDRAWALS:'["584","1571","2585"]'},reader());
  assert.equal(held.items.length,0);
});
