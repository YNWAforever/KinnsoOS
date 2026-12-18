import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {NextRequest}=require('next/server');
const result=await build({entryPoints:[fileURLToPath(new URL('../proxy.ts',import.meta.url))],bundle:true,write:false,platform:'node',format:'cjs',external:['next/server'],plugins:[{name:'session-refresh',setup(b){
 b.onResolve({filter:/^@supabase\/ssr$/},()=>({path:'session',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`export function createServerClient(origin,key,{cookies}){return{auth:{getUser:async()=>{cookies.setAll([{name:'session',value:'refreshed',options:{httpOnly:true,secure:true,sameSite:'lax',path:'/'}}]);return{data:{user:{id:'fixture'}}};}}};}`,loader:'js'}));
}}]});
const mod={exports:{}};new Function('require','module','exports',result.outputFiles[0].text)(require,mod,mod.exports);
test('proxy preserves supported public document languages on forwarded requests',async()=>{for(const locale of ['ja','ko','th','zh-tw','zh-cn']){const response=await mod.exports.proxy(new NextRequest(`https://kinnso-os.vercel.app/${locale}/articles`));assert.equal(response.headers.get('x-middleware-request-x-kinnso-locale'),locale);}});
test('page alias preserves query and refreshed secure session cookies without caching',async t=>{
 const values={KINNSO_SUPABASE_URL:'https://approved.supabase.co',KINNSO_APPROVED_SUPABASE_ORIGIN:'https://approved.supabase.co',KINNSO_LEGACY_AUTH_ORIGIN:'https://approved.supabase.co',KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
 for(const[k,v]of Object.entries(values)){const previous=process.env[k];process.env[k]=v;t.after(()=>{if(previous===undefined)delete process.env[k];else process.env[k]=previous;});}
 const response=await mod.exports.proxy(new NextRequest('https://kinnso-os.vercel.app/zh-hk/creator?tab=guides'));
 assert.equal(response.status,307);assert.equal(response.headers.get('location'),'https://kinnso-os.vercel.app/zh-HK/studio?tab=guides');
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 const cookie=response.cookies.get('session');assert.equal(cookie.value,'refreshed');assert.equal(cookie.httpOnly,true);assert.equal(cookie.secure,true);assert.equal(cookie.sameSite,'lax');
 for(const method of ['POST','PUT','PATCH','DELETE']){const response=await mod.exports.proxy(new NextRequest('https://kinnso-os.vercel.app/zh-hk/creator',{method}));assert.equal(response.headers.get('location'),null);}
});
test('public starter rechecks pass through the proxy without session refresh cookies',async t=>{
 const values={KINNSO_SUPABASE_URL:'https://approved.supabase.co',KINNSO_APPROVED_SUPABASE_ORIGIN:'https://approved.supabase.co',KINNSO_LEGACY_AUTH_ORIGIN:'https://approved.supabase.co',KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_test'};
 for(const[k,v]of Object.entries(values)){const previous=process.env[k];process.env[k]=v;t.after(()=>{if(previous===undefined)delete process.env[k];else process.env[k]=previous;});}
 for(const path of ['/api/starter-trip','/api/starter-trip/']){
  const response=await mod.exports.proxy(new NextRequest('https://kinnso-os.vercel.app'+path,{method:'POST',headers:{cookie:'session=expired'}}));
  assert.equal(response.headers.get('x-middleware-next'),'1');
  assert.equal(response.headers.get('set-cookie'),null);
  assert.deepEqual(response.cookies.getAll(),[]);
  assert.equal(response.headers.get('cache-control'),'private, no-store');
 }
 const page=await mod.exports.proxy(new NextRequest('https://kinnso-os.vercel.app/en/workroom/plan'));
 assert.equal(page.cookies.get('session').value,'refreshed');
});
test('workspace aliases add canonical view and record parameters without dropping existing filters',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 const response=await mod.exports.proxy(new NextRequest('https://kinnso-os.vercel.app/en/admin/creators/'+id+'?status=active&view=ignored'));
 const location=new URL(response.headers.get('location'));
 assert.equal(location.pathname,'/en/ops');
 assert.equal(location.searchParams.get('status'),'active');
 assert.equal(location.searchParams.get('view'),'creators');
 assert.equal(location.searchParams.get('id'),id);
 assert.equal(location.searchParams.has('creator'),false);
});

const origin='https://app.test';
const request=(path,method='GET')=>mod.exports.proxy(new NextRequest(origin+path,{method}));
const locales=['ja','ko','th','zh-cn','zh-tw'];
const audit=[
 ['sign-in'],['sign-up'],['forgot-password'],['auth/reset-password','reset-password'],['trips'],
 ['studio'],['studio/guides'],['studio/guides/new'],['creator','studio'],['studio/scan'],
 ['merchants/dashboard/bookings','merchant','section'],['admin/bookings','ops','view'],
 ['ops/settlements'],['feed','explore'],['creators/apply','studio'],['merchants/apply','merchant'],
 ['studio/copilot'],['studio/offers'],['studio/earnings'],
];
for(const locale of locales)test(locale+' maps the 19 failed audit paths on GET and HEAD only',async()=>{
 for(const [path,native=path,selector] of audit){
  const source='/'+locale+'/'+path+'?filter=open&filter=past';
  for(const method of ['GET','HEAD']){
   const response=await request(source,method);
   assert.equal(response.status,307,source);
   const url=new URL(response.headers.get('location'));
   assert.equal(url.origin,origin);
   assert.equal(url.pathname,'/'+(path==='feed'?locale:'en')+'/'+native,source);
   assert.deepEqual(url.searchParams.getAll('filter'),['open','past']);
   assert.equal(url.searchParams.get('fromLocale'),path==='feed'?null:locale);
   if(selector)assert.equal(url.searchParams.get(selector),'bookings');
   assert.equal((await request(url.pathname+url.search,method)).headers.get('location'),null);
  }
  for(const method of ['POST','PUT','PATCH','DELETE','OPTIONS']){
   const response=await request(source,method);
   assert.equal(response.headers.get('location'),null);
   assert.equal(response.headers.get('x-middleware-rewrite'),null);
  }
 }
});

test('the proxy never redirects a callback, even when the legacy locale uses lowercase',async()=>{
 for(const locale of ['en','zh-HK','zh-hk',...locales]){
  for(const route of ['auth/callback','auth/sign-out','callback']){
   const response=await request('/'+locale+'/'+route+'?code=proof');
   assert.equal(response.headers.get('location'),null);
   assert.equal(response.headers.get('x-middleware-rewrite'),null);
  }
 }
});

test('private proofs never enter a new Location, including nested queries',async()=>{
 for(const path of ['/zh-hk/sign-in','/ko/forgot-password','/th/auth/reset-password','/ja/creator','/zh-cn/admin/bookings']){
  const next='/ja/studio?tab=mine&access_token=private#token=private';
  const response=await request(path+'?code=private&TOKEN_HASH=private&access_token=private&refresh_token=private&session_id=private&invite=private&next='+encodeURIComponent(next)+'#access_token=private&next=%2Frequests');
  const location=response.headers.get('location');
  assert.ok(location && !location.includes('private'),path);
  assert.equal(new URL(location).searchParams.get('next'),'/en/studio?tab=mine&fromLocale=ja');
  assert.equal(response.headers.get('referrer-policy'),'no-referrer');
  if(path.includes('reset-'))assert.equal(new NextRequest(location).nextUrl.hash,'#recovery');
 }
 for(const locale of ['en','zh-hk',...locales]){
  const response=await request('/'+locale+'/ops/accept-invite?token='+'a'.repeat(64));
  assert.equal(response.headers.get('location'),null);
  const internal=new URL(response.headers.get('x-middleware-rewrite'));
  assert.equal(internal.pathname,locale==='zh-hk'?'/zh-HK/ops/accept-invite':'/en/ops/accept-invite');
  assert.equal(internal.searchParams.has('token'),false);
  assert.equal(response.headers.get('referrer-policy'),'strict-origin');
 }
});

test('previously issued directory query keys map to id while a native id wins',async()=>{
 const id='11111111-1111-4111-8111-111111111111';
 for(const key of ['creator','merchant']){
  const url='/en/ops?view='+key+'s&'+key+'='+id;
  const response=await request(url);
  assert.equal(response.headers.get('location'),origin+'/en/ops?view='+key+'s&id='+id);
  assert.equal((await request(url+'&id=native')).headers.get('location'),origin+'/en/ops?view='+key+'s&id=native');
  assert.equal((await request('/en/ops?view='+key+'s&id='+id)).headers.get('location'),null);
 }
});

test('only the two retired article paths open unfiltered discovery in the original public language',async()=>{
 for(const prefix of ['', '/en','/zh-hk','/zh-HK',...locales.map(locale=>'/'+locale)]){
  const language=prefix==='/zh-hk'?'/zh-HK':prefix||'/en';
  for(const path of ['/post/old-ramen','/articles/dining/ramen-guide']){
   const source=prefix+path+'?q=other&city=Tokyo&filter=mine&legacy=spoofed&next=/requests&token=private';
   for(const method of ['GET','HEAD']){
    const response=await request(source,method);
    assert.equal(response.status,307);
    assert.equal(response.headers.get('location'),origin+language+'/explore?legacy=old-ramen');
   }
   for(const method of ['POST','PUT','PATCH','DELETE','OPTIONS']){
    assert.equal((await request(source,method)).headers.get('location'),null);
   }
  }
 }
 for(const source of ['/fr/post/old-ramen','/post/other','/ja/post/old-ramen-extra','/en/articles/food/ramen-guide',
    '/articles/dining/other','/articles/dining/ramen-guide/details','/ja/articles/dining/ramen-guide/','/ko/post/old%2Dramen']){
   assert.equal((await request(source)).headers.get('location'),null,source);
 }
});
