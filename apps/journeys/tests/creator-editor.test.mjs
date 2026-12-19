import * as fieldDirections from '../lib/walks/field-directions.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
const ops=await import('../lib/creators/editor-operations.ts').catch(()=>({}));
const content=()=>({days:[0,2,5].map(offset=>({offset,title:`Day ${offset}`,stops:[{title:'Same',description:'First'},{title:'Same',description:'Second'}]}))});
test('HH:mm accepts only actual minute boundaries and an unset value',()=>{
 assert.equal(typeof ops.parseTimeOfDay,'function');
 for(const [input,minutes] of [['',null],['00:00',0],['23:59',1439]])assert.deepEqual(ops.parseTimeOfDay(input),{ok:true,minutes});
 for(const value of ['24:00','9:99','9:00','12:60','-1',' 09:00'])assert.deepEqual(ops.parseTimeOfDay(value),{ok:false});
 assert.equal(ops.formatTimeOfDay(null),'');assert.equal(ops.formatTimeOfDay(0),'00:00');assert.equal(ops.formatTimeOfDay(1439),'23:59');
});
test('day reorder keeps intentional gaps, stop identity and the immutable input',()=>{
 const original=content(),before=structuredClone(original);assert.equal(typeof ops.moveDay,'function');
 const moved=ops.moveDay(original,0,2);assert.deepEqual(moved.days.map(d=>d.offset),[0,2,5]);assert.deepEqual(moved.days.map(d=>d.title),['Day 2','Day 5','Day 0']);
 assert.deepEqual(original,before);assert.equal(ops.moveDay(original,-1,2),original);assert.equal(ops.moveDay(original,0,99),original);
 const stops=ops.moveStop(original,0,0,1);assert.deepEqual(stops.days[0].stops.map(s=>s.description),['Second','First']);assert.deepEqual(original,before);
 assert.equal(ops.moveStop(original,0,0,99),original);assert.equal(ops.moveStop(original,99,0,1),original);
});
test('deleting the last stop produces an empty authored day and Undo restores the exact input',()=>{
 assert.equal(typeof ops.removeStop,'function');const original=content();const first=ops.removeStop(original,0,0),empty=ops.removeStop(first,0,0);
 assert.equal(empty.days[0].stops.length,0);assert.equal(original.days[0].stops.length,2);
 const undo=structuredClone(first);assert.equal(undo.days[0].stops[0].description,'Second');
});

for(const item of ['day','stop'])for(const focusState of ['control','chosen-field','disabled-control-blur']){
 test(`${item} reorder ${focusState==='chosen-field'?'respects a field selected before its deferred focus':focusState==='disabled-control-blur'?'retains keyboard focus when its moved control becomes disabled':'focuses the moved item while the author stays on its control'}`,async()=>{
  const source=await readFile(new URL('../app/travel/CreatorWorkspace.tsx',import.meta.url),'utf8');
  const compiled=await transform(source+'\nexport {CreatorEditor};',{loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'});
  const states=[],refs=[],effects=[],frames=[];let cursor=0,tree;
  const hooks={useId:()=>':editor:',useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return[states[i],value=>states[i]=typeof value==='function'?value(states[i]):value];},useRef(initial){const i=cursor++;return refs[i]??(refs[i]={current:initial});},useEffect(work,deps){const i=cursor++,old=effects[i];if(!old||deps.some((value,j)=>!Object.is(value,old.deps[j])))effects[i]={work,deps,pending:true};}};
  const origin={matches:selector=>selector===':disabled'&&focusState==='disabled-control-blur'},chosenField={},body={},document={activeElement:origin,body,querySelector:()=>movedField},movedField={focus(){document.activeElement=movedField;}};
  const blank=()=>({title:'',city:'',summary:'',content:{days:[0,2].map(offset=>({offset,title:`Day ${offset}`,stops:['First','Second'].map(description=>({title:'Same',description,placeId:null,startMinuteOfDay:null,durationMinutes:null}))}))}});
  const jsx=(type,props)=>({type,props}),module={exports:{}};
  runInContext(compiled.code,createContext({module,exports:module.exports,crypto,window:{addEventListener(){},removeEventListener(){}},document,CSS:{escape:key=>key},requestAnimationFrame:callback=>frames.push(callback),setTimeout:()=>0,clearTimeout(){},require:name=>{
   if(name==='./UnsavedDraftGuard')return{useUnsavedDraftGuard(){return()=>false;}};if(name==='react')return hooks;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};if(name==='next/link')return{__esModule:true,default:'a'};
   if(name==='./CreatorContentStatus')return{CreatorContentStatus:()=>null};if(name==='./DraftAttestation')return{DraftAttestation:()=>null};if(name==='./CreatorAvatar')return{CreatorAvatar:()=>null};if(name==='./CreatorPerformance')return{CreatorPerformance:()=>null};if(name==='./AvailabilityPanel')return{AvailabilityPanel:()=>null};if(name==='./GuidePricePanel')return{GuidePricePanel:()=>null};
    if(name==='../../lib/creators/profile-draft')return{clearProfileDraft(){},cleanProfile:profile=>profile,profileByteLength:()=>0,profileWithinLimits:()=>true,readProfileDraft:()=>null,writeProfileDraft:()=>({savedAt:''}),draftSavedLabel:()=>''};
    if(name==='../../lib/creators/identity')return{checkIdentity:()=>({ok:true,displayName:'',handle:''}),identityMessage:()=>'',normalizeHandle:value=>value};if(name==='./CreatorBookingInbox')return{CreatorBookingInbox:()=>null};if(name==='next/navigation')return{useRouter:()=>({replace(){}})};if(name==='./ui')return{useApp:()=>({t:en=>en,href:path=>'/en/'+path})};
   if(name==='../../lib/creators/contracts')return{emptyDraft:blank,creators:{}};
   if(name==='./StarterCoverage')return{StarterCoverage(){throw Error('Coverage requires server inventory');}};
   if(name==='./WorkspaceServiceState')return{WorkspaceServiceState(){throw Error('Editor must not render the entry service state');}};
   if(name==='./CreatorCollaborationTasks')return{CreatorCollaborationTasks(){throw Error('The editor must not render the overview');}};
   if(name==='../../lib/creators/handles')return{PLATFORMS:[]};if(name==='../../lib/trips/local-drafts')return{};if(name==='../../lib/creators/editor-operations')return ops;
    if(name==='../../lib/walks/field-directions')return fieldDirections;
    if(name==='./WorldStopPicker')return{};
    if(name==='./WalkScouting')return{WalkScouting:()=>null};
    if(name==='./CreatorWalkRoutes')return{CreatorWalkRoutes:()=>null};
   if(name==='./AvailabilityPanel')return{AvailabilityPanel:()=>null};if(name==='./GuidePricePanel')return{GuidePricePanel:()=>null};
    if(name==='../../lib/creators/profile-draft')return{clearProfileDraft(){},cleanProfile:profile=>profile,profileByteLength:()=>0,profileWithinLimits:()=>true,readProfileDraft:()=>null,writeProfileDraft:()=>({savedAt:''}),draftSavedLabel:()=>''};
    if(name==='../../lib/creators/identity')return{checkIdentity:()=>({ok:true,displayName:'',handle:''}),identityMessage:()=>'',normalizeHandle:value=>value};
    throw Error('Unexpected dependency '+name);
  }}));
  function render(){cursor=0;tree=module.exports.CreatorEditor({path:'studio/guides/new'});for(const effect of effects)if(effect?.pending){effect.pending=false;effect.work();}}
  function elements(node){if(arguments.length===0)node=tree;if(!node||typeof node!=='object')return[];return[node,...[node.props?.children].flat(Infinity).flatMap(child=>elements(child))];}
  render();render();const button=elements().find(element=>element.type==='button'&&element.props.children===(item==='day'?'Move day down':'Move stop down')&&!element.props.disabled);
  assert.ok(button);button.props.onClick();render();assert.equal(frames.length,1);
  if(focusState==='chosen-field')document.activeElement=chosenField;
  if(focusState==='disabled-control-blur')document.activeElement=body;
  frames[0](0);
  assert.equal(document.activeElement,focusState==='chosen-field'?chosenField:movedField,'preserve moved-item keyboard focus and explicit next-field choice');
 });
}

for(const locale of [null,'en','zh-HK'])test(locale ? 'pilot publish preserves the draft and retry intent in '+locale : 'a non-retryable save cannot restart autosave until correction or an explicit retry',async()=>{
 const source=await readFile(new URL('../app/travel/CreatorWorkspace.tsx',import.meta.url),'utf8');
 const compiled=await transform(source+'\nexport {CreatorEditor};',{loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'});
 const states=[],refs=[],effects=[],timers=[],writes=[];let cursor=0,tree;
 const hooks={useId:()=>':editor:',useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return[states[i],v=>states[i]=typeof v==='function'?v(states[i]):v];},useRef(initial){const i=cursor++;return refs[i]??(refs[i]={current:initial});},useEffect(work,deps){const i=cursor++,old=effects[i];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j])))effects[i]={work,deps,cleanup:old?.cleanup,pending:true};}};
 const blank=()=>({title:'',city:'',summary:'',content:{days:[{offset:0,title:'',stops:[{title:'',description:'',placeId:null,startMinuteOfDay:null,durationMinutes:null}]}]}});
 const payload={...blank(),title:'Retained input',city:'Hong Kong',summary:'Summary'}; payload.content.days[0].stops[0].title='Stop';
 const jsx=(type,props)=>({type,props}),module={exports:{}};
 runInContext(compiled.code,createContext({module,exports:module.exports,crypto,window:{addEventListener(){},removeEventListener(){}},
  setTimeout:fn=>{const timer={fn,active:true};timers.push(timer);return timer;},clearTimeout:timer=>timer.active=false,
  require:name=>{
   if(name==='./UnsavedDraftGuard')return{useUnsavedDraftGuard(){return()=>false;}};if(name==='react')return hooks;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};if(name==='next/link')return{__esModule:true,default:'a'};
   if(name==='./CreatorContentStatus')return{CreatorContentStatus:()=>null};if(name==='./DraftAttestation')return{DraftAttestation:()=>null};if(name==='./CreatorAvatar')return{CreatorAvatar:()=>null};if(name==='./CreatorPerformance')return{CreatorPerformance:()=>null};if(name==='./CreatorBookingInbox')return{CreatorBookingInbox:()=>null};if(name==='next/navigation')return{useRouter:()=>({replace(){}})};if(name==='./ui')return{useApp:()=>({t:(en,zh)=>locale==="zh-HK"?zh:en,href:path=>'/en/'+path})};
   if(name==='../../lib/creators/contracts')return{emptyDraft:blank,creators:{get:async()=>({ok:true,data:{payload,revision:3,publishedVersion:0,sourceChanged:false}}),publish:(...args)=>new Promise(resolve=>writes.push({args,resolve})),save:(...args)=>new Promise(resolve=>writes.push({args,resolve}))}};
   if(name==='./StarterCoverage')return{StarterCoverage(){throw Error('Coverage requires server inventory');}};
   if(name==='./WorkspaceServiceState')return{WorkspaceServiceState(){throw Error('Editor must not render the entry service state');}};
   if(name==='./CreatorCollaborationTasks')return{CreatorCollaborationTasks(){throw Error('The editor must not render the overview');}};
   if(name==='../../lib/creators/handles')return{PLATFORMS:[]};if(name==='../../lib/trips/local-drafts')return{};if(name==='../../lib/creators/editor-operations')return ops;
    if(name==='../../lib/walks/field-directions')return fieldDirections;
    if(name==='./WorldStopPicker')return{};
    if(name==='./WalkScouting')return{WalkScouting:()=>null};
    if(name==='./CreatorWalkRoutes')return{CreatorWalkRoutes:()=>null};
   if(name==='./AvailabilityPanel')return{AvailabilityPanel:()=>null};if(name==='./GuidePricePanel')return{GuidePricePanel:()=>null};
    if(name==='../../lib/creators/profile-draft')return{clearProfileDraft(){},cleanProfile:profile=>profile,profileByteLength:()=>0,profileWithinLimits:()=>true,readProfileDraft:()=>null,writeProfileDraft:()=>({savedAt:''}),draftSavedLabel:()=>''};
    if(name==='../../lib/creators/identity')return{checkIdentity:()=>({ok:true,displayName:'',handle:''}),identityMessage:()=>'',normalizeHandle:value=>value};
    throw Error('Unexpected dependency '+name);
  }}));
 function render(){cursor=0;tree=module.exports.CreatorEditor({path:locale?'studio/guides/example/edit':'studio/guides/new'});for(const e of effects)if(e?.pending){e.pending=false;e.cleanup?.();e.cleanup=e.work();}}
 function elements(node){if(arguments.length===0)node=tree;if(!node||typeof node!=='object')return[];return[node,...[node.props?.children].flat(Infinity).flatMap(n=>elements(n))];}
 if(locale){
  render();await Promise.resolve();render();
  const find=label=>elements().find(e=>e.type==='button'&&e.props.children===label);
  const publish=()=>find(locale==='en'?'Publish structured version':'發布結構化版本');
  assert.equal(publish().props.disabled,false);
  publish().props.onClick();render();
  const review=elements().find(e=>e.type==='input'&&e.props.type==='checkbox');
  assert.ok(review,'creator publication must require an explicit review');
  review.props.onChange({target:{checked:true}});render();
  const confirm=find(locale==='en'?'Confirm publication now':'確認現在發布');
  assert.ok(confirm);
  const attempt=confirm.props.onClick();render();
  writes[0].resolve({ok:false,code:'UNAVAILABLE',retryable:true});await attempt;render();
  const retry=elements().find(e=>e.type==='button'&&e.props.onClick&&e.props.children===(locale==='en'?'Retry same action':'重試同一操作'));
  assert.ok(retry);
  const retried=retry.props.onClick();render();
  assert.deepEqual(writes[1].args,writes[0].args);
  writes[1].resolve({ok:false,code:'PILOT_REVIEW_REQUIRED',retryable:false});await retried;render();
  assert.ok(elements().some(e=>e.props.children===(locale==='en'
    ? 'This draft needs pilot review before publication. Your draft is kept.'
    : '這份草稿須通過試點審核才能發布，草稿已保留。')));
  assert.ok(elements().some(e=>e.props.value==='Retained input'));
  assert.equal(publish().props.disabled,false);
  return;
 }
 const button=()=>elements().find(e=>e.type==='button'&&e.props.children==='Save draft');render();render();
 const title=elements().find(e=>e.type==='label'&&e.props.children?.[0]==='Guide title').props.children[1];title.props.onChange({target:{value:'Retained input'}});render();
 const action=button().props.onClick();render();writes[0].resolve({ok:false,code:'INVALID',retryable:false});await action;render();
 assert.equal(timers.filter(t=>t.active).length,0,'invalid writes must not automatically repeat');assert.equal(elements().find(e=>e.type==='label'&&e.props.children?.[0]==='Guide title').props.children[1].props.value,'Retained input');
 const retry=button().props.onClick();render();assert.equal(writes.length,2);assert.notEqual(writes[0].args[2],writes[1].args[2]);writes[1].resolve({ok:false,code:'INVALID',retryable:false});await retry;
});
