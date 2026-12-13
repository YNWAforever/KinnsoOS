import assert from 'node:assert/strict';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import raw from '../lib/places/world-data.json' with {type:'json'};
import {activeWorldDirectory, readWorldPlace, searchWorldPlaces, parseWorldQuery} from '../lib/places/world.ts';
import {publicLanguages} from '../lib/seo/public-language.ts';
import {searchCatalog as publicCatalogSearch} from '../lib/agent-connect/catalog.ts';

const env={KINNSO_SUPABASE_URL:'https://approved.supabase.co',KINNSO_APPROVED_SUPABASE_ORIGIN:'https://approved.supabase.co',
  KINNSO_LEGACY_AUTH_ORIGIN:'https://approved.supabase.co',KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_local',
  KINNSO_WORLD_PLACES_ENABLED:'true'};
const active=raw.places.map(p=>({id:p.id,provider_place_id:'wikidata:'+p.qid,status:'active'}));
const reviewed=new Set(active.map(p=>p.id));

test('city pages verify only their own inventory, including withdrawals, in one small request',async()=>{
  const ids=raw.places.filter(p=>p.cityId==='Q8646').map(p=>p.id);
  const visible=reader(active.filter(p=>p.id!==ids[0]));
  let calls=0;
  const small=async(url,init)=>{
    calls++;
    assert.deepEqual(JSON.parse(init.body).p_ids,ids);
    return visible(url,init);
  };
  const rows=await activeWorldDirectory('zh-HK',env,small,'Q8646');
  assert.deepEqual(rows.map(r=>r.id),ids.slice(1));
  assert.deepEqual(await activeWorldDirectory('en',env,small,'Q9999999999999'),[]);
  assert.equal(calls,1);
});
function reader(rows=active){
  return async (value,init)=>{
    const url=new URL(value);
    assert.equal(url.origin,env.KINNSO_SUPABASE_URL);
    assert.equal(init.cache,'no-store');
    assert.equal(init.redirect,'error');
    if(init.method==='POST'){
      assert.equal(url.pathname,'/rest/v1/rpc/active_world_places');
      assert.equal(url.search,'');
      assert.deepEqual(init.headers,{apikey:env.KINNSO_SUPABASE_PUBLISHABLE_KEY,'Content-Type':'application/json'});
      const {p_ids}=JSON.parse(init.body);
      const requested=new Set(p_ids);
      assert(requested.size>0 && requested.size<=7000 && requested.size===p_ids.length);
      assert(p_ids.every(id=>reviewed.has(id)));
      return Response.json([{active:Object.fromEntries(rows.filter(r=>requested.has(r.id)&&r.status==='active')
        .map(r=>[r.id,r.provider_place_id.slice('wikidata:'.length)]))}]);
    }
    assert.equal(init.method,'GET');
    assert.equal(url.pathname,'/rest/v1/places');
    assert.equal(url.searchParams.get('status'),'eq.active');
    assert.equal(url.searchParams.get('provider'),'eq.manual');
    assert.equal(url.searchParams.get('select'),'id,provider_place_id,status');
    assert.equal(init.headers.apikey,env.KINNSO_SUPABASE_PUBLISHABLE_KEY);
    const filter=url.searchParams.get('id');
    assert.match(filter,/^in\.\([0-9a-f,-]+\)$/);
    const ids=new Set(filter.slice(4,-1).split(','));
    assert(url.href.length<=2048);
    assert(ids.size<=45 && Array.from(ids).every(id=>reviewed.has(id)));
    return Response.json(rows.filter(row=>ids.has(row.id)));
  };
}
const search=(q={},rows)=>searchWorldPlaces({locale:'en',...q},env,reader(rows));

test('world data has unique, stable records linked to the selected cities and referenced sources',async()=>{
  assert.equal(raw.version,1);
  assert([5474,20000].includes(raw.places.length));
  assert(Object.keys(raw.cities).length>=71 && Object.keys(raw.cities).length<=2000);
  assert.equal(new Set(raw.places.map(p=>p.id)).size,raw.places.length);
  assert.equal(new Set(raw.places.map(p=>p.qid)).size,raw.places.length);
  const countries=new Set(),regions=new Set();
  for(const p of raw.places){
    assert.match(p.id,/^[0-9a-f-]{36}$/);assert.match(p.qid,/^Q[1-9]\d+$/);
    const c=raw.cities[p.cityId]; assert(c);
    assert(p.revision>0 && c.revision>0);
    assert(p.names.en);
    assert(Math.abs(p.lat)<=90 &&Math.abs(p.lng)<=180);
    assert(c.timezone);
    countries.add(c.countryCode);regions.add(c.region);
  }
  assert(countries.size>=50);assert.equal(regions.size,6);
  const first=await search();assert.equal(first.total,raw.places.length);assert.equal(first.items.length,12);
  const second=await search({page:2});assert(second.hasMore);
  assert(!first.items.some(p=>second.items.some(r=>r.id===p.id)));
});

test('seven languages can search by native or English city and inspect a uniquely sourced place',async()=>{
  for(const lang of publicLanguages){
    const result=await search({locale:lang,q:'Eiffel Tower'});
    assert.equal(result.status,'ready');const one=result.items[0];
    assert.equal(one.cityId,'Q90');assert.equal(one.slug,'q243');assert.equal(one.countryCode,'FR');assert.equal(one.timezone,'Europe/Paris');
    assert.equal(one.url,'/'+lang+'/places/q243');
    assert.equal(one.sourceUrl,'https://www.wikidata.org/wiki/Q243');
    assert.deepEqual(await readWorldPlace(one.slug,lang,env,reader()),one);
  }
  for(const [q,slug] of [['京都','kyoto'],['東京鐵塔','q183536'],['艾菲爾鐵塔','q243'],['Tour Eiffel','q243'],['Reykjavik','reykjavík']]){
    const r=await search({q});assert(r.items.some(p=>p.slug===slug||p.city.toLowerCase()===slug),q);
  }
  assert((await search({region:'africa',category:'historic'})).items.every(p=>p.region==='africa'&&p.category==='historic'));
  assert.equal((await search({q:'Paris',region:'asia'},[active.find(p=>p.provider_place_id==='wikidata:Q243')])).total,0);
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
    ['ja','イギリス','GB'],['ko','대한민국','KR'],['th','สหรัฐอเมริกา','US'],['zh-HK','美國','US'],
    ['en','日本','JP'],['en','香港','HK'],['zh-cn','Taiwan','TW'],['en','Macau','MO'],['en','ประเทศไทย','TH']]){
    const r=await search({locale,q});
    assert(r.items.length>0 && r.items.every(p=>p.countryCode===code),q);
    const agent=await publicCatalogSearch('places',{locale,q,limit:5},env,reader());
    assert(agent.items.some(i=>i.sourceUrl===r.items[0].sourceUrl),q);
  }
});

test('visibility reads are limited to reviewed IDs even alongside unrelated rows',async()=>{
  const extra=Array.from({length:1000},(_,n)=>({id:'public-'+n,provider_place_id:'wikidata:Q'+n,status:'active'}));
  const r=await search({},[...extra,...active]);
  assert.equal(r.total,raw.places.length);
});

test('invalid filters, excessive requests and mixed selection modes are rejected',()=>{
  for (const q of ['q=%FF','q=%C3%28','limit=25','page=0','page=20001','region=unknown','category=nope','q=a&q=b','locale=fr','id=abc','ids='+active[0].id+'&q=hello',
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
  const held=await publicCatalogSearch('places',{locale:'en',q:'Maokong',limit:5},{...env,KINNSO_AGENT_WITHDRAWALS:'["584","1571","2585"]'},reader([]));
  assert.equal(held.items.length,0);
});

test('directory verifies each source, preserves inventory order and rechecks withdrawals',async()=>{
  const rows=[active[1],active[0],{...active[2],provider_place_id:active[0].provider_place_id},{...active[3],status:'hidden'}];
  const directory=await activeWorldDirectory('en',env,reader(rows));
  assert.deepEqual(directory.map(p=>p.id),active.slice(0,2).map(p=>p.id));
  assert.deepEqual(directory,(await search({},rows)).items);
  assert.deepEqual(await activeWorldDirectory('en',env,reader([])),[]);
});

test('exact selection and detail each issue a single GET for only the requested reviewed IDs',async()=>{
  const requests=[];
  const transport=async (url,init)=>{
    requests.push([init.method,new URL(url).searchParams.get('id')]);
    return reader()(url,init);
  };
  const ids=active.slice(0,40).map(r=>r.id).reverse();
  const result=await searchWorldPlaces({locale:'en',ids},env,transport);
  assert.deepEqual(result.items.map(p=>p.id),ids);
  const detail=await readWorldPlace(result.items[0].slug,'en',env,transport);
  assert.deepEqual(detail,result.items[0]);
  assert.deepEqual(requests,[['GET','in.('+ids.join(',')+')'],['GET','in.('+ids[0]+')']]);
  const unknown='00000000-0000-0000-0000-000000000000';
  assert.deepEqual((await searchWorldPlaces({locale:'en',ids:[unknown]},env,transport)).items,[]);
  assert.equal(requests.length,2);
});

test('directory rejects failed or malformed visibility reads and search reports an outage',async()=>{
  for(const transport of [
    async()=>Response.json([],{status:503}),async()=>Response.json([{active:{}},{active:{}}]),
    ...[[],[{}],[{active:null}],[{active:[]}],[{active:{[active[0].id]:42}}],[{active:'x'.repeat(500000)}]]
      .map(value=>async()=>Response.json(value)),
  ]){
    await assert.rejects(()=>activeWorldDirectory('en',env,transport));
    assert.deepEqual(await searchWorldPlaces({locale:'en'},env,transport),{status:'unavailable'});
  }
  await assert.rejects(()=>activeWorldDirectory('en',{},reader()));
});

async function fixture(count) {
  const places=Array.from({length:count},(_,i)=>({
    ...raw.places[0],id:'00000000-0000-5000-8000-'+String(i).padStart(12,'0'),
    qid:'Q'+(10000000000+i),names:{en:i===count-1?'Sample':'Sample '+i},aliases:[],
  }));
  const bundle=await build({
    entryPoints:[fileURLToPath(new URL('../lib/places/world.ts',import.meta.url))],
    bundle:true,write:false,platform:'node',format:'esm',
    plugins:[{name:'inventory',setup(builder){
      builder.onLoad({filter:/world-data\.json$/},()=>({loader:'json',contents:JSON.stringify({...raw,places})}));
    }}],
  });
  const large=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
  return {places,large};
}

test('7,000 reviewed identities use one request per read, with stable ranking, pagination and English fallback',async()=>{
  const {places,large}=await fixture(7000);
  let calls=0;
  const transport=async (url,init)=>{
    calls++;
    assert.equal(new URL(url).pathname,'/rest/v1/rpc/active_world_places');
    assert.equal(init.method,'POST');
    assert.deepEqual(JSON.parse(init.body),{p_ids:places.map(p=>p.id)});
    return Response.json([{active:Object.fromEntries(places.map(p=>[p.id,p.qid]))}]);
  };
  const all=await large.activeWorldDirectory('ko',env,transport);
  assert.equal(calls,1);
  assert.deepEqual(all.map(p=>p.id),places.map(p=>p.id));
  assert.equal(all[0].title,'Sample 0');
  assert.equal(all[0].language,'en');
  assert.equal(all[0].cityId,places[0].cityId);
  const first=await large.searchWorldPlaces({locale:'th',q:'Sample'},env,transport);
  assert.equal(calls,2);
  assert.equal(first.total,7000);
  assert.deepEqual(first.items.slice(0,2).map(p=>p.title),['Sample','Sample 0']);
  const last=await large.searchWorldPlaces({locale:'ja',page:292,limit:24},env,transport);
  assert.equal(calls,3);
  assert.equal(last.hasMore,false);
  assert.deepEqual(last.items.map(p=>p.id),all.slice(-16).map(p=>p.id));
});

test('20,000 places use three concurrent, independently verified chunks in inventory order',async()=>{
  const {places,large}=await fixture(20000);
  const pending=[];
  const transport=async (url,init)=>{
    assert.equal(new URL(url).pathname,'/rest/v1/rpc/active_world_places');
    assert.equal(init.method,'POST');
    assert.equal(init.cache,'no-store');
    const {p_ids}=JSON.parse(init.body);
    return new Promise(resolve=>pending.push({p_ids,resolve}));
  };
  const directory=large.activeWorldDirectory('ko',env,transport);
  assert.deepEqual(pending.map(r=>r.p_ids.length),[7000,7000,6000]);
  assert.deepEqual(pending.flatMap(r=>r.p_ids),places.map(p=>p.id));
  // A hidden row in the second chunk cannot be restored by a different chunk.
  for(const i of [2,1,0]){
    const rows=places.slice(i*7000,(i+1)*7000);
    const active=Object.fromEntries(rows.map(p=>[p.id,p.qid]));
    if(i===1) delete active[places[7000].id];
    if(i===0) active[places[7000].id]=places[7000].qid;
    if(i===2) active[places[14000].id]='Q1';
    pending[i].resolve(Response.json([{active}]));
  }
  const all=await directory;
  assert.deepEqual(all.map(p=>p.id),places.filter((_,i)=>i!==7000&&i!==14000).map(p=>p.id));
  const byId=new Map(places.map(p=>[p.id,p.qid]));
  const requests=[];
  const visible=async (_,init)=>{
    const {p_ids}=JSON.parse(init.body);
    requests.push(p_ids.length);
    return Response.json([{active:Object.fromEntries(p_ids.map(id=>[id,byId.get(id)]))}]);
  };
  const last=await large.searchWorldPlaces({locale:'th',page:20000,limit:1},env,visible);
  assert.deepEqual(requests,[7000,7000,6000]);
  assert.equal(last.total,20000);
  assert.equal(last.hasMore,false);
  assert.equal(last.items[0].language,'en');
  assert.equal(last.items[0].id,places.at(-1).id);
  const ranked=await large.searchWorldPlaces({locale:'en',q:'Sample'},env,visible);
  assert.equal(ranked.items[0].id,places.at(-1).id);
  requests.length=0;
  const narrow=await large.searchWorldPlaces({locale:'en',q:'Sample 19998'},env,visible);
  assert.deepEqual(requests,[1]);
  assert.equal(narrow.items[0].id,places[19998].id);
  const hidden=await large.searchWorldPlaces({locale:'en',q:'Sample 19998'},env,async()=>Response.json([{active:{}}]));
  assert.equal(hidden.total,0);
  assert.deepEqual(hidden.items,[]);
  const outage=async (url,init)=>JSON.parse(init.body).p_ids[0]===places[7000].id
    ? Response.json([],{status:503}) : visible(url,init);
  assert.deepEqual(await large.searchWorldPlaces({locale:'en'},env,outage),{status:'unavailable'});
  await assert.rejects(large.activeWorldDirectory('en',env,outage));
});
