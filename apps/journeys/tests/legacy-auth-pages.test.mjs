import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {safeReturnPath} from '../lib/auth/return-path.ts';
import {authCallbackUrl,authPath,pageAuthIntent} from '../lib/auth/auth-intent.ts';

const require=createRequire(import.meta.url);
const {NextRequest}=require('next/server');
const origin='https://app.test';
const account='11111111-1111-4111-8111-111111111111';
const localeSet=['en','zh-HK','zh-hk','ja','ko','th','zh-cn','zh-tw'];
const compiled=await build({
 stdin:{resolveDir:fileURLToPath(new URL('../',import.meta.url)),contents:
   "export {proxy} from './proxy';"+
   "export {default as guardedPage} from './app/[locale]/[[...route]]/page';"+
   "export {signIn,authenticatePassword} from './app/[locale]/sign-in/actions';"+
   "export {GET as callback} from './app/[locale]/auth/callback/route';"+
   "export {GET as canonical} from './app/auth/callback/route';"+
   "export {EntryPage} from './app/auth/EntryPage';"+
   "export {default as SignInPage} from './app/[locale]/sign-in/page';"+
   "export {resetPassword} from './app/[locale]/reset-password/actions';"},
 bundle:true,write:false,platform:'node',format:'cjs',packages:'external',
 plugins:[{name:'isolated-account',setup(builder){
   builder.onResolve({filter:/supabase\/server$/},()=>({path:'client',namespace:'fixture'}));
   builder.onResolve({filter:/\/travel\/Workbench$/},()=>({path:'workspace',namespace:'fixture'}));
   builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='workspace'?
      'export const Workbench=()=>null;':'export async function serverClient(){return fixture.client}'}));
 }}],
});

// Run the real page, callback, proof, proxy and reset action against an in-memory Auth boundary.
function setup(){
 const jar=new Map(),writes=[],exchanges=[];
 let user=null;
 const fixture={client:{auth:{
   getUser:async()=>({data:{user}}),
   signInWithPassword:async input=>{
     assert.deepEqual(Object.keys(input).sort(),['email','password']);
     user={id:account};
     return {error:null,data:{user}};
   },
   getClaims:async()=>({data:{claims:{sub:user?.id,session_id:'current-session'}}}),
   exchangeCodeForSession:async code=>{
     exchanges.push(code);
     user={id:account};
     return {data:{user,redirectType:code==='verified-recovery'?'recovery':null}};
   },
   updateUser:async()=>{writes.push('update');return{data:{user}};},
 }}};
 const env={KINNSO_SITE_URL:origin,KINNSO_AUTH_RECOVERY_SECRET:'s'.repeat(32),
  KINNSO_SUPABASE_URL:origin,KINNSO_APPROVED_SUPABASE_ORIGIN:origin,KINNSO_LEGACY_AUTH_ORIGIN:origin,KINNSO_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};
 const module={exports:{}};
 new Function('require','module','exports','process','fixture',compiled.outputFiles[0].text)(name=>{
  if(name==='next/link')return 'a';
  if(name==='next/navigation')return {redirect:path=>{throw Object.assign(new Error('redirect'),{path});},notFound:()=>assert.fail('unexpected 404')};
  if(name==='next/headers')return {cookies:async()=>({get:key=>jar.get(key),getAll:()=>[],delete:key=>jar.delete(key),set:(key,value,options)=>jar.set(key,{value,options})})};
  if(name==='@supabase/ssr')return {createServerClient:()=>fixture.client};
  return require(name);
 },module,module.exports,{env},fixture);
 const api=module.exports;
 async function render(url){
  const [,locale,entry]=url.pathname.split('/');
  const props={params:Promise.resolve({locale}),searchParams:Promise.resolve(Object.fromEntries(url.searchParams))};
  const tree=entry==='sign-in'?await api.SignInPage(props):await api.EntryPage({...props,entry,action:api.resetPassword});
  return renderToStaticMarkup(tree);
 }
 return {api,render,jar,writes,exchanges,signIn:()=>{user={id:account};}};
}

test('old reset URLs replace implicit fragments and offer fresh recovery without accepting a session as proof',async()=>{
 for(const locale of localeSet){
  const {api,render,jar,writes,exchanges,signIn}=setup();
  signIn();
  jar.set('kinnso-recovery',{value:'not-a-valid-proof'});
  const path='/'+locale+'/auth/reset-password?code=private&access_token=private&next=%2Frequests';
  const response=await api.proxy(new NextRequest(origin+path));
  assert.equal(response.status,307);
  const url=new NextRequest(response.headers.get('location')).nextUrl;
  const accountLocale=locale.toLowerCase()==='zh-hk'?'zh-HK':'en';
  assert.equal(url.pathname,'/'+accountLocale+'/reset-password');
  assert.equal(url.hash,'#recovery');
  assert.ok(!url.href.includes('private'));
  const html=await render(url);
  assert.match(html,/forgot-password\?next=/);
  assert.doesNotMatch(html,/type="password"|private/);
  const form=new FormData();form.set('locale',accountLocale);form.set('next','/requests');
  await assert.rejects(api.resetPassword(form),error=>error.path.startsWith('/'+accountLocale+'/forgot-password?'));
  assert.deepEqual([exchanges,writes],[[],[]]);
 }
});

test('verified localized recovery retains a mixed-language booking task and consumes only the session-bound proof',async()=>{
 const {api,render,jar,writes}=setup();
 const next='/zh-hk/merchants/dashboard/bookings?company='+account;
 const expected='/zh-HK/merchant?company='+account+'&section=bookings';
 const url=origin+'/ja/auth/callback?'+new URLSearchParams({next,flow:'recovery',code:'verified-recovery'});
 const response=await api.callback(new Request(url),{params:Promise.resolve({locale:'ja'})});
 const target=new URL(response.headers.get('location'));
 assert.equal(target.pathname,'/en/reset-password');
 assert.equal(target.searchParams.get('next'),expected);
 assert.ok(!target.href.includes('verified-recovery'));
 const proof=jar.get('kinnso-recovery');
 assert.equal(proof.options.httpOnly,true);
 assert.equal(proof.options.secure,true);
 const html=await render(target);
 assert.match(html,/type="password"/);
 assert.ok(!html.includes(proof.value));
 const form=new FormData();
 for(const [key,value] of Object.entries({locale:'en',next:'/en/ops',password:'fixture-only',confirmation:'fixture-only'}))form.set(key,value);
 await assert.rejects(api.resetPassword(form),error=>error.path===expected);
 assert.equal(jar.size,0);
 await assert.rejects(api.resetPassword(form),error=>error.path.startsWith('/en/forgot-password?'));
 assert.deepEqual(writes,['update']);
});

test('an ordinary code cannot authorize recovery and ambiguous credentials never exchange',async()=>{
 const {api,jar,exchanges}=setup();
 for(const query of ['code=a&code=b','code=a&token_hash=b','code=a&next=/requests&next=/studio']){
  const response=await api.canonical(new Request(origin+'/auth/callback?'+query));
  assert.equal(response.status,400);
 }
 assert.deepEqual(exchanges,[]);
 const response=await api.canonical(new Request(origin+'/callback?code=ordinary&flow=recovery&next=/zh-hk/requests'));
 assert.equal(new URL(response.headers.get('location')).pathname,'/zh-HK/forgot-password');
 assert.equal(jar.size,0);
});

test('public language hints retain the guide and booking return links through every account page',async()=>{
 const {api,render}=setup();
 for(const locale of localeSet.slice(3)){
  for(const entry of ['sign-in','sign-up','forgot-password']){
   const next='/'+locale+'/g/'+account+'?bookmark=1';
   const response=await api.proxy(new NextRequest(origin+'/'+locale+'/'+entry+'?'+new URLSearchParams({next})));
   const url=new URL(response.headers.get('location'));
   assert.equal(url.pathname,'/en/'+entry);
   const html=await render(url);
   assert.ok(html.includes('href="/'+locale+'/explore"'));
   assert.ok(html.includes('value="'+next+'"'));
  }
  const intent=pageAuthIntent({fromLocale:locale},'en','sign-in');
  assert.equal(intent.next,'/en/trips?fromLocale='+locale);
 }
});

test('unlocalized account returns are bounded, proof-free and preserve nested adoption and history anchors',()=>{
 for(const path of ['/requests#experiences','/bookmarks','/saved','/account/data','/inbox','/studio/guides/new','/workroom/plan']){
  assert.equal(safeReturnPath(path,'zh-HK'),'/zh-HK'+path);
 }
 for(const path of ['/unknown','/fr/requests','/api/users','/sign-in','/en/callback','/en/%61uth/callback','/en//bad','/requests%2f..']){
  assert.equal(safeReturnPath(path,'en'),'/en/trips',path);
 }
 const adoption='/en/trips?next='+encodeURIComponent('/en/g/'+account+'?adopt=1&flow='+account);
 assert.equal(safeReturnPath(adoption),adoption);
 for(const next of ['/en/ops/accept-invite#token=private','/en/ops/accept-invite?token=private',
   '/ja/studio?query=%2523invite%253Dprivate','/ko/trips?next=%2Fen%2Fmerchant%2Finvitation%23invite%3Dprivate',
   '/zh-hk/merchant?access_token=private&refresh_token=private&token_hash=private']){
  const intent={locale:'en',flow:'sign-up',next};
  for(const value of [safeReturnPath(next),authPath(intent,'sign-in'),authCallbackUrl(intent,origin)])assert.ok(!value.includes('private'),value);
 }
});

test('signed-out page guards and password sign-in preserve the real creator, merchant and Ops destinations',async()=>{
 for (const locale of localeSet.slice(3)){
  for(const path of ['studio','studio/guides','studio/guides/new','studio/guides/'+account+'/edit','creator','studio/scan',
    'merchants/dashboard/bookings','admin/bookings','admin/creators/'+account,'admin/merchants/'+account,
    'ops/settlements','creators/apply','merchants/apply','studio/copilot','studio/offers','studio/earnings','requests']){
   const {api,render}=setup();
   const source='/'+locale+'/'+path+'?tab=active&filter=one&filter=two';
   const handoff=await api.proxy(new NextRequest(origin+source));
   const target=new URL(handoff.headers.get('location'));
   const [,language,...route]=target.pathname.split('/');
   const searchParams=Object.fromEntries(target.searchParams);
   searchParams.filter=target.searchParams.getAll('filter');
   let signIn;
   await assert.rejects(api.guardedPage({params:Promise.resolve({locale:language,route}),searchParams:Promise.resolve(searchParams)}),error=>{
    if (!error.path) return false;
    signIn=new URL(error.path,origin);
    return signIn.pathname==='/en/sign-in';
   });
   const next=signIn.searchParams.get('next');
   assert.equal(next,target.pathname+target.search,source);
   const html=await render(signIn);
   assert.ok(html.includes('href="/'+locale+'/explore"'));
   const form=new FormData();
   for (const [key,value] of Object.entries({locale:language,email:'fixture@example.test',password:'local-only',next})) form.set(key,value);
   await assert.rejects(api.signIn(form),error=>error.path===next);
  }
 }
});

test('invitation authentication returns an identity without redirecting or sending its proof to Auth',async()=>{
 const {api}=setup();
 const form=new FormData();
 form.set('email','fixture@example.test');
 form.set('password','local-only');
 form.set('next','/en/ops/accept-invite#token=private');
 assert.deepEqual(await api.authenticatePassword(form),{actorId:account,error:null});
});
