import assert from 'node:assert/strict';
import {test} from 'node:test';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import recipes from '../lib/editorial/starters.json' with {type:'json'};
import world from '../lib/places/world-data.json' with {type:'json'};
import {workspaceHarness} from './helpers/workspace-harness.mjs';

const actorId = '11111111-1111-4111-8111-111111111111';
const query = 'starter=tokyo-daiso&lang=zh-tw';
const path = 'studio/guides/new';
const recipe = recipes.find(row => row.key === 'tokyo-daiso' && row.locale === 'zh-tw');
const places = recipe.placeIds.map(id => world.places.find(p => p.id === id));
const article = {
  id:recipe.id, locale:recipe.locale, title:recipe.original, category:'shopping', date:'2026-01-01',
  url:'https://www.kinnso.ai/zh-tw/articles/'+recipe.id, cityIds:['Q1490'],
};

// Run the actual session checks, endpoint and exact world lookup with local
// adapters. No real account, archive download, database or Next server.
const compiled = await build({
  entryPoints:['app/api/creator/guide-starter/route.ts'], bundle:true, write:false, platform:'node', format:'cjs', packages:'external',
  plugins:[{name:'starter-ports', setup(b) {
    b.onResolve({filter:/(\/supabase\/server|\/archive\.ts|\/world-data\.json)$/},
      args => ({path:args.path, namespace:'fixture'}));
    b.onLoad({filter:/.*/, namespace:'fixture'}, () => ({contents:`
      export const serverClient = async () => ports.client;
      export const readArchive = (...args) => ports.archive(...args);
      export default ports.world;
    `}));
  }}],
});
const load = new Function('require','module','exports','ports','process','fetch',compiled.outputFiles[0].text);
function fixture({roles=['creator'], articles=[article], active=places, secondCity,
  source='bundled', archiveThrows=false, placesOffline=false}={}) {
  const calls = [], reads = [], module = {exports:{}};
  const directory = secondCity ? {...world, places:world.places.map(p =>
    p.id === places[1].id ? {...p, cityId:secondCity} : p)} : world;
  const origin = 'https://test.supabase.co';
  const env = {KINNSO_SUPABASE_URL:origin, KINNSO_LEGACY_AUTH_ORIGIN:origin, KINNSO_APPROVED_SUPABASE_ORIGIN:origin,
    KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test', KINNSO_ENABLED_CAPABILITIES:'creator'};
  const client = {
    auth:{getUser:async()=>({data:{user:{id:actorId}}})},
    rpc:async name=>{assert.equal(name,'kinnso_actor');return {data:{id:actorId,roles}};},
  };
  load(createRequire(import.meta.url),module,module.exports,{
    client, world:directory, archive:async (locale,settings)=>{
      assert.equal(settings,env);
      calls.push(locale);
      if (archiveThrows) throw Error('offline');
      return {source, search:()=>articles};
    },
  },{env},async (url,init)=>{
    assert.equal(url.pathname,'/rest/v1/places');
    assert.equal(init.method,'GET');
    reads.push(url.searchParams.get('id'));
    if (placesOffline) return new Response(null,{status:503});
    return Response.json(active.toReversed().map(p=>({id:p.id,status:p.status??'active',provider_place_id:'wikidata:'+p.qid})));
  });
  return {calls, reads, get:(search=query,actor=actorId)=>module.exports.GET(new Request('https://journeys.example/api/creator/guide-starter?'+search,
    {headers:{'X-Kinnso-Intent-Actor':actor}}))};
}

test('the preview exposes only the curated route, source and ordered active places in the reading language', async()=>{
  const {calls,reads,get}=fixture();
  const response=await get();
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(calls,['zh-tw']);
  assert.deepEqual(reads,['in.('+recipe.placeIds.join(',')+')']);
  const {url}=article;
  assert.equal(places.length,2);
  assert.deepEqual(await response.json(),{ok:true,data:{route:recipe.route,article:{title:recipe.title,url},stops:places.map(p=>{
    const city=world.cities[p.cityId].names;
    return {placeId:p.id,title:p.names['zh-tw'],city:city['zh-tw']};
  })}});
});

test('changed accounts, non-creators and ambiguous or injected queries cannot reach the resolver', async()=>{
  const {calls,get}=fixture();
  assert.equal((await get(query,crypto.randomUUID())).status,401);
  const denied=fixture({roles:[]});
  assert.equal((await denied.get()).status,403);
  assert.deepEqual(denied.calls,[]);
  for (const search of ['starter=tokyo-daiso','lang=en','starter=invalid&lang=xx','starter=..%2Ffoo&lang=en',
    query+'&title=forged',query+'&href=https://example.org',query+'&place='+places[0].id,query+'&starter=another',query+'&lang=en'])
    assert.equal((await get(search)).status,400,search);
  assert.deepEqual(calls,[]);
});

test('withdrawn or wrong-language articles and incomplete or unrelated place sets cannot seed a draft', async()=>{
  for (const options of [{articles:[]},{articles:[{...article,locale:'en'}]},
    {articles:[{...article,cityIds:[]}]},{active:places.slice(1)},
    {active:[places[0],{...places[1],status:'inactive'}]}]) {
    const response=await fixture(options).get();
    assert.equal(response.status,404);
    assert.equal((await response.json()).data,undefined);
  }
});

test('two associated cities still reject a mixed route in the private preview', async()=>{
  const secondCity = 'Q35765';
  const mixedPreview = await fixture({secondCity, articles:[{...article,cityIds:['Q1490',secondCity]}]}).get();
  assert.equal(mixedPreview.status, 404)
  assert.equal(mixedPreview.headers.get('cache-control'),'private, no-store');
});

test('private preview reports unavailable Places or upstream archive reads', async()=>{
  for (const options of [{placesOffline:true},{archiveThrows:true},{source:'unavailable',articles:[]},
    {source:'workspace',articles:[{...article,newsroom:'original'}]}]) {
    const offlinePreview = await fixture(options).get();
    assert.equal(offlinePreview.status, 503)
    assert.equal(offlinePreview.headers.get('cache-control'),'private, no-store');
  }
});

test('client session expiry retains the validated language and key on sign-in and registration', async()=>{
  const view=await workspaceHarness('CreatorWorkspace',{}, {path,actorId:null,starterQuery:query,locale:'en'});
  for (const [label,entry] of [['Sign in to continue','sign-in'],['Create a creator account','sign-up']]) {
    const url=new URL(view.find('a',label).props.href,'https://journeys.example');
    assert.equal(url.pathname,'/en/'+entry);
    assert.equal(url.searchParams.get('next'),'/en/'+path+'?'+query);
  }
});

test('expired header sign-in preserves only a valid new-guide starter and language', async()=>{
  const entry=await build({entryPoints:['app/travel/AccountMenu.tsx'],bundle:true,write:false,platform:'node',
    format:'cjs',packages:'external',external:['./ui','./AccountSignOut']});
  const state=[],module={exports:{}};
  let cursor,pathname='/en/'+path,search=query;
  const ports={
    react:{useEffect(){},useRef:()=>({current:null}),useState(initial){
      const i=cursor++;
      return [state[i]??initial,value=>{state[i]=value;}];
    }},
    'next/link':{__esModule:true,default:'a'},
    'next/navigation':{usePathname:()=>pathname,useSearchParams:()=>new URLSearchParams(search)},
    './ui':{useApp:()=>({t:en=>en,href:task=>'/en/'+task}),Icon:'icon'},
    './AccountSignOut':{AccountSignOut:'signout'},
  };
  const require=createRequire(import.meta.url);
  const fetch=async url=>{
    assert.equal(url,'/api/session');
    return Response.json({ok:true,data:null});
  };
  new Function('module','exports','require','fetch',entry.outputFiles[0].text)(
    module,module.exports,name=>ports[name]??require(name),fetch);
  function render(actor={id:actorId,roles:['creator']}) {
    cursor=0;
    function elements(node) {
      return node?.props?[node,...[node.props.children].flat(Infinity).flatMap(elements)]:[];
    }
    return elements(module.exports.AccountMenu({actor}));
  }
  const next=link=>new URL(link.props.href,'https://journeys.example').searchParams.get('next');
  assert.equal(next(render(null)[0]),pathname+'?'+query);
  render().find(e=>e.props['data-testid']==='account-trigger').props.onClick();
  await new Promise(resolve=>setImmediate(resolve));
  const signIn=()=>render().find(e=>e.props.children==='Sign in again');
  assert.equal(next(signIn()),pathname+'?'+query);
  for(const invalid of [query+'&lang=en',query+'&title=forged','starter=bad%2Fkey&lang=en','starter=kyoto&lang=invalid']){
    search=invalid;
    assert.equal(next(signIn()),pathname);
  }
  search=query;pathname='/en/studio/guides';
  assert.equal(next(signIn()),pathname);
});
