import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {pathToFileURL} from 'node:url';

const require=createRequire(import.meta.url);
const bundles=new Map();
export async function load(entry, actor=null, signInError=null, {env={}, readStarterInventory, shelf, userId=actor?.id, onCss}={}){
 if(!bundles.has(entry))bundles.set(entry,build({entryPoints:[entry],bundle:true,write:false,platform:'node',format:'cjs',packages:'external',outdir:'memory',supported:{'dynamic-import':false},plugins:[{name:'session-boundary',setup(b){
  b.onResolve({filter:/\/supabase\/server$/},()=>({path:'session',namespace:'fixture'}));
  b.onLoad({filter:/^session$/,namespace:'fixture'},()=>({contents:'export async function serverClient(){return globalThis.client}'}));
  b.onResolve({filter:/\/editorial\/starters$/},()=>({path:'starter-inventory',namespace:'fixture'}));
  b.onLoad({filter:/^starter-inventory$/,namespace:'fixture'},()=>({contents:'export const readStarterInventory=globalThis.readStarterInventory;'}));
  b.onResolve({filter:/\/travel\/Workbench$/},()=>({path:'workbench',namespace:'fixture'}));
  b.onLoad({filter:/workbench/,namespace:'fixture'},()=>({contents:'export const Workbench=()=>null;'}));
 }}]}));
 const compiled=await bundles.get(entry);
 if(onCss)onCss(compiled.outputFiles.find(file=>file.path.endsWith('.css')).text);
 const module={exports:{}};
 runInNewContext(compiled.outputFiles.find(file=>file.path.endsWith('.js')).text,{module,exports:module.exports,URL,URLSearchParams,AbortSignal,structuredClone,crypto,process:{env},readStarterInventory,client:{auth:{
  getUser:async()=>({data:{user:userId?{id:userId}:null},error:null}),
  signInWithPassword:async()=>({error:signInError}),
 },rpc:async()=>({data:actor,error:null})},require:name=>{
  if(name==='next/navigation')return{redirect:destination=>{throw Object.assign(new Error('redirect'),{destination});},notFound:()=>{throw Error('not_found');}};
  if(name==='./StarterShelf' && shelf)return shelf;
  if(name==='server-only')return {};
  if(name==='next/headers')return{cookies:async()=>({delete(){}})};
  return require(name);
 }});
 return module.exports;
}
export const entry='app/[locale]/[[...route]]/page.tsx';
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
 const anonymous=await load(entry),actor={id:'11111111-1111-4111-8111-111111111111',roles:['creator'],merchantMemberships:[]};
 const authenticated=await load(entry,actor);
 for(const locale of ['en','zh-HK']){
  for(const path of ['studio','studio/guides/new','studio/missions/22222222-2222-4222-8222-222222222222','studio/offers','studio/receipts','merchant','merchants/dashboard/profile','ops','ops/reports','admin']){
   test(`anonymous ${locale}/${path} goes to local sign-in with its full task`,async()=>{
    await assert.rejects(anonymous.default({params:Promise.resolve({locale,route:path.split('/')}),searchParams:Promise.resolve({tab:'drafts',filter:['new','active']})}),error=>{
     const url=new URL(error.destination,'https://kinnso-os.vercel.app');
     assert.equal(url.origin,'https://kinnso-os.vercel.app');
     assert.equal(url.pathname,`/${locale}/sign-in`);
     assert.equal(url.searchParams.get('next'),`/${locale}/${path}?tab=drafts&filter=new&filter=active`);
     return true;
    });
   });
  }
  test(`signed-in creator ${locale} enters the KinnsoOS studio`,async()=>{
   const page=await authenticated.default({params:Promise.resolve({locale,route:['studio']})});
   assert.equal(page.props.children.props.path,'studio');
   assert.equal(page.props.children.props.actor.id,actor.id);
  });
  test(`public and demo ${locale} entries remain accessible anonymously`,async()=>{
   for(const route of [['workspace'],['for-creators'],['merchant','invitation'],['demo','studio'],['demo','merchants','dashboard']]){
    assert.ok(await anonymous.default({params:Promise.resolve({locale,route})}));
   }
  });
 }

 const actions=await load('app/[locale]/sign-in/actions.ts');
 for(const locale of ['en','zh-HK','zh-hk'])test(`password sign-in returns to the local creator task (${locale})`,async()=>{
  const form=new FormData();
  for(const [key,value] of Object.entries({locale,next:`/${locale}/studio?tab=drafts`,email:'creator@example.test',password:'synthetic'}))form.set(key,value);
  await assert.rejects(actions.signIn(form),error=>{
   assert.equal(error.destination,`/${locale==='en'?'en':'zh-HK'}/studio?tab=drafts`);return true;
  });
  form.set('next','https://remix-kinnso-web.vercel.app/en/studio');
  await assert.rejects(actions.signIn(form),error=>{assert.equal(error.destination,`/${locale==='en'?'en':'zh-HK'}/trips`);return true;});
 });

 for(const [locale,lang,key] of [
  ['en','zh-tw','tokyo-daiso'], ['zh-HK','zh-HK','tokyo-daiso'],
  ['en','zh-tw','ueno-seven'], ['zh-HK','zh-HK','ueno-seven'],
  ['en','en','tokyo-daiso'], ['en','ja','nara-kofukuji-yakushiji-rail'],
  ['en','ja','kuala-lumpur-klcc-merdeka-route'],
 ])test(`guide starter keeps ${key} in ${lang} through ${locale} account sign-in`,async()=>{
  const query={starter:key,lang};
  const next='/'+locale+'/studio/guides/new?'+new URLSearchParams(query);
  await assert.rejects(anonymous.default({params:Promise.resolve({locale,route:['studio','guides','new']}),searchParams:Promise.resolve(query)}),error=>{
   const url=new URL(error.destination,'https://journeys.example');
   assert.equal(url.pathname,'/'+locale+'/sign-in');
   assert.equal(url.searchParams.get('next'),next);
   return true;
  });
  const form=new FormData();
  for(const [key,value] of Object.entries({locale,next,email:'creator@example.test',password:'dummy-value'}))form.set(key,value);
  await assert.rejects(actions.signIn(form),error=>error.destination===next);
 });

 test('failed sign-in keeps the creator destination on the retry form',async()=>{
  const failed=await load('app/[locale]/sign-in/actions.ts',null,{message:'invalid credentials'});
  const form=new FormData();
  for(const [key,value] of Object.entries({locale:'zh-HK',next:'/zh-HK/studio?tab=drafts',email:'creator@example.test',password:'synthetic'}))form.set(key,value);
  await assert.rejects(failed.signIn(form),error=>{
   const url=new URL(error.destination,'https://kinnso-os.vercel.app');
   assert.equal(url.pathname,'/zh-HK/sign-in');assert.equal(url.searchParams.get('next'),'/zh-HK/studio?tab=drafts');assert.equal(url.searchParams.get('error'),'failed');return true;
  });
 });
}
