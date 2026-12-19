import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as adoptionIntent from '../lib/guides/adoption-intent.ts';

const source=await readFile(new URL('../app/travel/TripWorkspace.tsx',import.meta.url),'utf8');
const compiled=await transform(source,{loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'});
function preview(actorId,id,valid=true){
 const ImportPreview=()=>null,module={exports:{}},jsx=(type,props,key)=>({type,props,key});
 const context=createContext({module,exports:module.exports,require:name=>{
  if(name==='react')return{useState:initial=>[initial===true&&!valid?false:initial,()=>{}],useRef:initial=>({current:initial}),useEffect:()=>{}};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
  if(name==='next/link')return{__esModule:true,default:'a'};
  if(name==='next/navigation')return{useRouter:()=>({}),useSearchParams:()=>new URLSearchParams()};
  if(name==='../../lib/guides/adoption-intent')return adoptionIntent;
  if(name==='./UnsavedDraftGuard')return{useDraftNavigation:()=>()=>{},useUnsavedDraftGuard:()=>()=>false};
  if(name==='./ui')return{useApp:()=>({locale:'en',t:en=>en,href:path=>'/en/'+path,ready:true})};
  if(name==='./ImportPreview')return{ImportPreview};
  return{};
 }});
 runInContext(compiled.code,context);
 const tree=module.exports.TripWorkspace({actorId,id});
 const flatten=node=>Array.isArray(node)?node.flatMap(flatten):!node||typeof node!=='object'?[]:[node,...flatten(node.props?.children)];
 const nodes=flatten(tree),children=tree.props.children;
 const shelves=nodes.filter(node=>node.type===ImportPreview);
 const slot=nodes.find(node=>node.props?.children===shelves[0]&&shelves.length);
 return {nodes,shelves,slot,index:children.indexOf(slot)};
}
test('the keyed device slot follows guest heading or account content and precedes guest sign-in',()=>{
 const guest=preview(null),account=preview('account-A'),invalid=preview('account-A',undefined,false);
 for(const view of [guest,account,invalid]){
  assert.equal(view.shelves.length,1);
  assert.ok(view.slot.key);
  assert.equal(view.slot.key,guest.slot.key);
  assert.equal(view.index,1);
 }
 const position=(view,predicate)=>view.nodes.findIndex(predicate);
 const heading=position(guest,n=>n.type==='h1'),slot=guest.nodes.indexOf(guest.slot);
 const prompt=position(guest,n=>n.props.children==='Sign in to keep trips in your Kinnso account.');
 assert.ok(heading>=0&&heading<slot&&slot<prompt&&prompt<position(guest,n=>n.type==='a'&&n.props.children==='Sign in'));
 const status=position(account,n=>n.props['data-testid']==='trip-save-state');
 assert.ok(status>=0&&status<account.nodes.indexOf(account.slot));
 assert.equal(account.shelves[0].props.actorId,'account-A');
 assert.equal(guest.shelves[0].props.actorId,null);
 assert.equal(invalid.slot.props.hidden,true);
 assert.equal(invalid.shelves[0].props.actorId,null);
});
test('private-trip deep links omit unrelated copies',()=>{
 for(const actor of [null,'account-A'])assert.equal(preview(actor,'private-trip-A').shelves.length,0);
});
const guideCode=await transform(await readFile(new URL('../app/travel/GuideWorkspace.tsx',import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'});
function guideRecovery(actorId,valid=true,kind='itinerary',all=false,locale='en'){
 const GuestPlanner=()=>null,module={exports:{}},jsx=(type,props)=>({type,props});
 runInContext(guideCode.code,createContext({module,exports:module.exports,require:name=>{
  if(name==='react')return{useState:initial=>[initial===true&&!valid?false:initial,()=>{}],useRef:initial=>({current:initial}),useEffect:()=>{}};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};if(name==='next/link')return{__esModule:true,default:'a'};
  if(name==='next/navigation')return{useRouter:()=>({}),useSearchParams:()=>new URLSearchParams()};
  if(name==='../../lib/guides/adoption-intent')return adoptionIntent;
  if(name==='./UnsavedDraftGuard')return{useDraftNavigation:()=>()=>{},useUnsavedDraftGuard:()=>()=>false};
  if(name==='./ui')return{useApp:()=>({locale,t:(en,zh)=>locale==='en'?en:zh,href:path=>'/'+locale+'/'+path})};if(name==='./GuestPlanner')return{GuestPlanner};return{};
 }}));
 const id='11111111-1111-4111-8111-111111111111';
 const tree=module.exports.GuideWorkspace({id,actorId,initialGuide:{id,kind,version:2}});
 const nodes=node=>!node||typeof node!=='object'?[]:[node,...[node.props?.children].flat(Infinity).flatMap(nodes)];
 return all?nodes(tree):nodes(tree).filter(node=>node.type===GuestPlanner);
}
test('a valid signed-in guide view offers explicit device recovery with its current actor',()=>{
 const result=guideRecovery('account-A');assert.equal(result.length,1);assert.equal(result[0].props.actorId,'account-A');
 assert.equal(guideRecovery(null)[0].props.actorId,null);
});
test('invalidated guide views and summary content do not render a device itinerary editor',()=>{
 assert.equal(guideRecovery('account-A',false).length,0);assert.equal(guideRecovery(null,true,'summary').length,0);
});

for(const locale of ['en','zh-HK'])test(`summary guide offers explicit manual planning without an adoption action (${locale})`,()=>{
 const nodes=guideRecovery(null,true,'summary',true,locale);
 const link=nodes.find(n=>n.type==='a'&&n.props.children===(locale==='en'?'Build your own itinerary':'建立自己的行程'));
 assert.ok(link,'summary readers need a next step');assert.equal(link.props.href,'/'+locale+'/trips');
 assert.equal(nodes.some(n=>n.type==='button'&&n.props.children==='Apply published itinerary'),false);
});
