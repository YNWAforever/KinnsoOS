import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as validation from '../lib/api/validation.ts';
import * as bookingLabelsModule from '../lib/seo/booking-labels.ts';
import * as publicLanguageModule from '../lib/seo/public-language.ts';

const compiled=await transform(
 (await readFile(new URL('../app/travel/BookingRequestPanel.tsx',import.meta.url),'utf8'))+'\nexport {BookingForm};',
 {loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'},
);
const recoveryCompiled=await transform(
 await readFile(new URL('../app/travel/useWorkspaceRecovery.ts',import.meta.url),'utf8'),
 {loader:'ts',format:'cjs',target:'es2022'},
);
const tick=()=>new Promise(resolve=>setImmediate(resolve));

function runtime(){
 const states=[],refs=[],effects=[];let cursor=0,changed=false;
 const react={
  useState(initial){const index=cursor++;if(!(index in states))states[index]=typeof initial==='function'?initial():initial;return[states[index],value=>{const next=typeof value==='function'?value(states[index]):value;if(!Object.is(next,states[index])){states[index]=next;changed=true;}}];},
  useRef(initial){const index=cursor++;return refs[index]??(refs[index]={current:initial});},
  useId(){return'booking-request-form';},
  useCallback(fn,deps){const index=cursor++,old=refs[index];if(!old||deps.some((value,position)=>!Object.is(value,old.deps[position]))){refs[index]={fn,deps};return fn;}return old.fn;},
  useEffect(work,deps){const index=cursor++,old=effects[index];if(!old||deps.some((value,position)=>!Object.is(value,old.deps[position])))effects[index]={work,deps,pending:true,cleanup:old?.cleanup};},
 };
 const jsx=(type,props)=>({type,props});
 async function mount(component,props){
  const render=()=>{cursor=0;changed=false;const tree=component(props);for(const effect of effects)if(effect?.pending){effect.pending=false;effect.cleanup?.();effect.cleanup=effect.work();}return tree;};
  let tree=render();
  for(let index=0;index<5;index++){await tick();if(changed)tree=render();}
  return{tree:()=>tree,render:()=>{tree=render();return tree;},unmount(){for(const effect of effects)effect?.cleanup?.();}};
 }
 return{react,jsx,mount};
}

function panelEnvironment({fetch,invalidations,recoveryCalls}){
 const rt=runtime(),module={exports:{}};
 const context=createContext({
  module,exports:module.exports,Error,URL,URLSearchParams,AbortController,crypto,fetch,
  require:name=>{
   if(name==='react')return rt.react;
   if(name==='react/jsx-runtime')return{jsx:rt.jsx,jsxs:rt.jsx};
   if(name==='../../lib/journey-flow/client')return{currentGuideJourney:()=>'',guideJourneyHeaders:()=>undefined};
   if(name==='../../lib/api/validation')return validation;
   if(name==='../../lib/seo/booking-labels.ts')return bookingLabelsModule;
   if(name==='../../lib/seo/public-language.ts')return publicLanguageModule;
   if(name==='../../lib/trips/local-drafts')return{invalidateAccountViews:(...args)=>invalidations.push(args),subscribeAccountInvalidation:()=>()=>{}};
   if(name==='./useWorkspaceRecovery')return{useWorkspaceRecovery:args=>{recoveryCalls.push(args);return{ready:true,saved:false,error:'',retain:async()=>{},clear:async()=>{},release:async()=>{},complete:async()=>{}};}};
   if(name==='./ui')return{useApp:()=>({t:(en)=>en,href:path=>'/en/'+path,locale:'en',journeyFlowEnabled:false})};
   throw Error('unexpected dependency '+name);
  },
 });
 runInContext(compiled.code,context);
 return{module,mount:rt.mount};
}

function recoveryEnvironment(sync){
 const rt=runtime(),module={exports:{}};
 const context=createContext({
  module,exports:module.exports,
  window:{addEventListener(){},removeEventListener(){}},
  require:name=>{
   if(name==='react')return rt.react;
   if(name==='../../lib/trips/local-drafts')return{
    synchronizeAccountCache:async(...args)=>sync.push(args),
    readLocalWorkspaceRecovery:async()=>null,
    saveLocalWorkspaceRecovery:async()=>{},
    clearLocalWorkspaceRecovery:async()=>{},
    releaseLocalWorkspaceRecovery:async()=>{},
    completeLocalWorkspaceRecovery:async()=>{},
   };
   throw Error('unexpected dependency '+name);
  },
 });
 runInContext(recoveryCompiled.code,context);
 return{hook:module.exports.useWorkspaceRecovery,mount:rt.mount};
}

function nodes(tree){
 const result=[],stack=[tree];
 while(stack.length){
  const node=stack.pop();
  if(!node||typeof node!=='object')continue;
  result.push(node);
  for(const child of [node.props?.children].flat(Infinity))stack.push(child);
 }
 return result;
}

for(const measurementEnabled of [false,true]){
 test('booking account expiry uses measurement policy '+measurementEnabled,async()=>{
  const invalidations=[],recoveryCalls=[];
  const {module,mount}=panelEnvironment({
   invalidations,recoveryCalls,
   fetch:async url=>{
    if(String(url)==='/api/booking-requests')return{status:200,ok:true,json:async()=>({ok:true,data:{actorId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',items:[]}})};
    if(String(url)==='/api/guides/guide-1/unavailable')return{status:200,ok:true,json:async()=>({ok:true,data:{ranges:[]}})};
    throw Error('unexpected fetch '+url);
   },
  });
  const mounted=await mount(module.exports.BookingRequestPanel,{guideId:'guide-1',locale:'en',measurementEnabled});
  const bookingForm=nodes(mounted.tree()).find(node=>node.type?.name==='BookingForm');
  assert.ok(bookingForm,JSON.stringify(nodes(mounted.tree()).map(node=>[typeof node.type==='function'?node.type.name:node.type,node.props?.role,node.props?.['data-testid']])));
  assert.equal(bookingForm.props.measurementEnabled,measurementEnabled);
  bookingForm.props.onExpired();
  assert.deepEqual(invalidations,[[null,measurementEnabled]]);
  mounted.unmount();
 });

 test('booking form recovery receives measurement policy '+measurementEnabled,async()=>{
  const invalidations=[],recoveryCalls=[];
  const {module,mount}=panelEnvironment({invalidations,recoveryCalls,fetch:async()=>{throw Error('no fetch expected');}});
  const mounted=await mount(module.exports.BookingForm,{
   actorId:'actor-A',guideId:'guide-1',unavailable:[],onExpired(){},onSent(){},
   labels:bookingLabelsModule.bookingLabels.en,measurementEnabled,
  });
  assert.equal(recoveryCalls.length,1);
  assert.equal(recoveryCalls[0].journeyFlowEnabled,measurementEnabled);
  mounted.unmount();
 });
}

test('useWorkspaceRecovery forwards explicit policy and defaults measurement off',async()=>{
 for(const [journeyFlowEnabled,expected] of [[undefined,false],[false,false],[true,true]]){
  const sync=[];
  const {hook,mount}=recoveryEnvironment(sync);
  const props={actorId:'actor-A',scope:'booking-request:guide-1',authorized:true,draft:{note:'private'},pending:null,dirty:false,restore(){}};
  if(journeyFlowEnabled!==undefined)props.journeyFlowEnabled=journeyFlowEnabled;
  const mounted=await mount(value=>hook(value),props);
  assert.deepEqual(sync,[['actor-A',expected]]);
  mounted.unmount();
 }
});
