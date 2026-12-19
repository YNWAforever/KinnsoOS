import * as validation from '../lib/api/validation.ts';
import * as matchIds from '../lib/trips/match-place-ids.ts';
import * as tripContracts from '../lib/contracts/trips.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import {previewLocalImport} from '../lib/trips/import.ts';
import * as adoptionIntent from '../lib/guides/adoption-intent.ts';
import * as sessionClient from '../lib/auth/session-client.ts';

const guideId='11111111-1111-4111-8111-111111111111',tripId='22222222-2222-4222-8222-222222222222';
const snapshot=()=>({id:tripId,title:'Saved trip',destinationId:null,timezone:'Asia/Tokyo',startDate:null,status:'planning',revision:3,media:[],overrides:[],days:[{id:'day',offset:0,title:'Day',stops:[{id:'stop',title:'Stop',placeId:null,position:0,travellerNote:'Saved note',startMinuteOfDay:0,durationMinutes:30,source:null}]}]});
const tick=()=>new Promise(r=>setImmediate(r));
const compiled=await transform((await readFile(new URL('../app/travel/TripWorkspace.tsx',import.meta.url),'utf8'))+'\nexport {DayEditor,StopEditor};',{loader:'tsx',format:'cjs',jsx:'automatic'});
const compiledImport=await transform(await readFile(new URL('../app/travel/ImportPreview.tsx',import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic'});
const schedule=await import('../lib/trips/input-validation.ts').catch(()=>({}));
function draftStore(initial=null){
 let value=initial?JSON.parse(JSON.stringify(initial)):null;
 const cleared=[];
 return{
  cleared,get value(){return value},
  drafts:{
   readLocalDraft:async()=>value?JSON.parse(JSON.stringify(value)):null,
   saveLocalDraft:async(_owner,_trip,baseRevision,command,requestId)=>{value={baseRevision,command:JSON.parse(JSON.stringify(command)),requestId};},
   clearLocalDraft:async(owner,tripId,requestId)=>{cleared.push([owner,tripId,requestId]);if(value?.requestId===requestId)value=null;},
  },
 };
}
async function component(name='TripWorkspace',{locale='en',props={},ports={},search=''}={}){
 const state=[],refs=[],effects=[],invalidators=new Set(),invalidations=[],documentListeners=new Map(),writes=[],navigation=[],localWrites=[];
 let cursor=0,tree,changed=false,query=new URLSearchParams(search),inputProps={actorId:'actor-A',...props};
 const react={useState(v){const i=cursor++;if(!(i in state))state[i]=typeof v==='function'?v():v;return[state[i],v=>{const next=typeof v==='function'?v(state[i]):v;if(!Object.is(next,state[i]))changed=true;state[i]=next;}];},useRef(v){const i=cursor++;return refs[i]??(refs[i]={current:v});},useEffect(work,deps){const i=cursor++,old=effects[i];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j])))effects[i]={work,deps,pending:true,cleanup:old?.cleanup};}};
 react.useLayoutEffect=react.useEffect;
 const jsx=(type,props)=>({type,props}),module={exports:{}},router={refresh(){},replace(path){navigation.push({replace:path});query=new URLSearchParams();}};
 const clone=x=>JSON.parse(JSON.stringify(x));
 const tripPorts={list:async()=>({ok:true,data:{items:[],nextCursor:null}}),get:async()=>({ok:true,data:snapshot()}),create:async(...args)=>{writes.push(clone(args));return{ok:false,code:'UNAVAILABLE',retryable:true};},apply:async(...args)=>{writes.push(clone(args));return{ok:true,data:{...snapshot(),revision:4}};},remove:async()=>{writes.push('delete');return{ok:true,data:{deleted:true}};},creation:async()=>({ok:true,data:{tripId:null}}),...ports.trips};
 const creationRows=new Map(),creationKey=(owner,guide)=>owner+':'+(guide??'manual');
 const drafts={
  readPendingCreation:async(owner,guide)=>clone(creationRows.get(creationKey(owner,guide))??null),
  savePendingCreation:async(owner,intent,input)=>{creationRows.set(creationKey(owner,intent.guideId),{intent:clone(intent),input:clone(input)});return clone(input);},
  recordCreatedTrip:async(owner,guide,requestId,tripId)=>{const row=creationRows.get(creationKey(owner,guide));if(row?.intent.requestId===requestId)creationRows.set(creationKey(owner,guide),{intent:{...row.intent,tripId},input:null});},
  clearPendingCreation:async(owner,guide,requestId)=>{const row=creationRows.get(creationKey(owner,guide));if(row?.intent.requestId===requestId&&row.intent.tripId)creationRows.delete(creationKey(owner,guide));},
  restoreOriginalCreation:async(owner,guide,requestId,input)=>clone(input),
  clearRejectedCreation:async(owner,guide,requestId,input)=>{const key=creationKey(owner,guide),row=creationRows.get(key);if(row?.intent.requestId!==requestId||row.intent.tripId||JSON.stringify(row.input)!==JSON.stringify(input))throw Error('PENDING_DRAFT');creationRows.delete(key);},
  synchronizeAccountCache:async()=>{},readLocalSnapshot:async()=>null,saveLocalSnapshot:async()=>{},readLocalDraft:async()=>null,saveLocalDraft:async(...args)=>localWrites.push(clone(args)),clearLocalDraft:async()=>{},...ports.drafts,subscribeAccountInvalidation(fn){invalidators.add(fn);return()=>invalidators.delete(fn);},invalidateAccountViews(owner,policy){invalidations.push([owner,policy]);for(const fn of invalidators)fn(owner);}};
 const vmContext=createContext({module,exports:module.exports,Error,crypto,Intl,URLSearchParams,confirm:()=>true,navigator:{onLine:true},document:{visibilityState:'visible',addEventListener(type,handler){if(!documentListeners.has(type))documentListeners.set(type,new Set());documentListeners.get(type).add(handler);},removeEventListener(type,handler){documentListeners.get(type)?.delete(handler);}},fetch:ports.fetch??(()=>{throw Error('Unexpected network');}),require(path){
  if(path==='../../lib/api/validation')return validation;
  if(path==='../../lib/auth/session-client')return{readConfirmedSession:()=>sessionClient.readConfirmedSession(vmContext.fetch)};
  if(path==='react')return react;if(path==='react/jsx-runtime')return{jsx,jsxs:jsx};if(path==='next/link')return{__esModule:true,default:'a'};
  if(path==='next/navigation')return{useRouter:()=>router,useSearchParams:()=>query};if(path==='./ui')return{useApp:()=>({ready:true,locale,t:(en,zh)=>locale==='en'?en:zh,href:p=>'/'+locale+'/'+p,tripGuideMatchingEnabled:ports.tripGuideMatchingEnabled,tripIntentMode:ports.tripIntentMode})};
  if(path==='./UnsavedDraftGuard')return{useDraftNavigation:()=>p=>navigation.push(p),useUnsavedDraftGuard:state=>{ports.observeGuard?.(state);return()=>false;}};
  if(path==='../../lib/journey-flow/client')return {creationJourney:()=>null,readTripFlow:()=>null,recordTripReturn:async()=>{}};
  if(path==='../../lib/trips/repository')return{trips:tripPorts,request:ports.request??(async(...args)=>{writes.push(clone(args));return{ok:false,code:'UNAVAILABLE',retryable:true};})};
  if(path==='./model')return{read:()=>({session:{id:'local'}}),tripsFor:()=>ports.demoTrips??[]};
  if(path==='../../lib/trips/import')return{previewLocalImport};
  if(path==='../../lib/trips/guest-drafts')return{readGuestTrips:ports.readGuestTrips??(async()=>[]),restorableDeviceDrafts:x=>x};
  if(path==='./GuestPlanner')return{};
  if(path==='../../lib/trips/local-drafts')return drafts;
  if(path==='../../lib/contracts/trips')return tripContracts;
  if(path==='../../lib/trips/input-validation')return schedule;
  if(path==='../../lib/guides/adoption-intent')return adoptionIntent;
  if(path==='../../lib/guides/repository')return{guides:ports.guides??{get:async()=>({ok:false,code:'NOT_FOUND',retryable:false})}};
  if(path==='./TripIntentGuides')return{TripIntentGuides:()=>null};
  if(path==='../../lib/trips/match-place-ids')return matchIds;
  if(['./ImportPreview','./RecordCapture','./SharePreview','./TripWarnings','./TodayItinerary','./PendingAdoptionRecovery','./TripIndexShareHolds','../../lib/trips/export'].includes(path))return{};
  throw Error(path);
 }});
 runInContext((name==='ImportPreview'?compiledImport:compiled).code,vmContext);
 function render(){cursor=0;changed=false;tree=module.exports[name](inputProps);for(const e of effects)if(e?.pending){e.pending=false;e.cleanup?.();e.cleanup=e.work();}}
 async function settle(){for(let i=0;i<5;i++){await tick();if(changed)render();}}
 function nodes(node){if(arguments.length===0)node=tree;return!node||typeof node!=='object'?[]:[node,...[node.props?.children].flat(Infinity).flatMap(n=>nodes(n))];}
 const text=n=>typeof n==='string'||typeof n==='number'?String(n):n&&typeof n==='object'?[n.props?.children].flat(Infinity).map(text).join(' '):'';
 function field(label){const l=nodes().find(n=>n.type==='label'&&text(n).startsWith(label));return l&&nodes(l).find(n=>['input','textarea','select'].includes(n.type))||nodes().find(n=>n.props?.id===l?.props.htmlFor);}
 const button=label=>nodes().find(n=>n.type==='button'&&(n.props['aria-label']??text(n))===label);
 async function edit(label,value){const f=field(label);assert.ok(f,'field '+label);f.props.onChange({target:{value}});render();await settle();}
 async function submit(index=0){await nodes().filter(n=>n.type==='form')[index].props.onSubmit({preventDefault(){}});await settle();render();await settle();}
 render();await settle();
 return{render,settle,nodes,field,button,edit,submit,writes,navigation,localWrites,invalidations,text:()=>text(tree),status:()=>nodes().find(n=>n.props?.['data-testid']==='trip-save-state')?.props.children,async visibility(){for(const handler of [...(documentListeners.get('visibilitychange')??[])])await handler();await settle();},async invalidate(owner=null){for(const fn of invalidators)fn(owner);render();await settle();},async props(next){inputProps={...inputProps,...next};render();await settle();},unmount(){for(const e of effects)e?.cleanup?.();}};
}

test('TripWorkspace ignores unavailable sessions and invalidates only on a confirmed account change', async () => {
 const actorId='actor-A';
 let response={ok:false,status:503,json:async()=>({ok:false,code:'UNAVAILABLE'})};
 const h=await component('TripWorkspace',{props:{id:tripId,actorId},ports:{fetch:async()=>response}});
 await h.edit('Trip title','Private unsaved edit');
 await h.visibility();
 assert.deepEqual(h.invalidations,[]);
 assert.equal(h.field('Trip title').props.value,'Private unsaved edit');
 response={ok:true,status:200,json:async()=>({ok:true,data:{}})};
 await h.visibility();
 assert.deepEqual(h.invalidations,[]);
 assert.equal(h.field('Trip title').props.value,'Private unsaved edit');
 response={ok:true,status:200,json:async()=>({ok:true,data:null})};
 await h.visibility();
 assert.deepEqual(h.invalidations,[[null,true]]);
 assert.ok(!h.nodes().some(node=>node.type==='input'&&node.props.value==='Private unsaved edit'));
 assert.match(h.text(),/Sign in/);
});

test('an initial AUTH_REQUIRED hides a server private heading and leaves owner recovery untouched', async () => {
 const cleared=[];
 const h=await component('TripWorkspace',{props:{
  id:tripId,actorId:'actor-A',initialHeading:{actorId:'actor-A',tripId,title:'Private SSR heading'},
 },ports:{
  drafts:{clearLocalDraft:async(...args)=>cleared.push(args)},
  trips:{get:async()=>({ok:false,code:'AUTH_REQUIRED',retryable:false})},
 }});
 assert.match(h.text(),/Sign in/);
 assert.doesNotMatch(h.text(),/Private SSR heading|Download private trip/);
 assert.ok(!h.nodes().some(node=>node.type==='input'&&node.props.value==='Private SSR heading'));
 assert.ok(h.invalidations.some(([owner,policy])=>owner===null&&policy===true));
 assert.deepEqual(cleared,[]);
});

for(const [code,message] of [['AUTH_REQUIRED',/Sign in to load your trip/],['NOT_FOUND',/Trip not found/]]){
 test('reload '+code+' clears the loaded private snapshot, heading and download', async () => {
  let reads=0;
  const h=await component('TripWorkspace',{props:{id:tripId,actorId:'actor-A'},ports:{trips:{
   get:async()=>++reads===1?{ok:true,data:snapshot()}:{ok:false,code,retryable:false},
  }}});
  assert.match(h.text(),/Saved trip/);
  assert.ok(h.button('Download private trip for offline reading'));
  h.button('Load current version').props.onClick();h.render();await h.settle();
  if(code==='AUTH_REQUIRED')assert.match(h.text(),message);
  else assert.match(h.status(),message);
  assert.doesNotMatch(h.text(),/Saved trip|Private nickname|Download private trip/);
  assert.ok(!h.nodes().some(node=>node.type==='input'&&node.props.value==='Saved trip'));
  assert.ok(!h.nodes().some(node=>node.type==='textarea'&&node.props.value==='Saved note'));
 });
}

test('ownership denial preserves a recoverable edit only for its original owner', async () => {
 const requestId='33333333-3333-4333-8333-333333333333';
 const stored={requestId,baseRevision:3,command:{type:'updateStop',id:'stop',patch:{travellerNote:'Owner A recovered note'}}};
 const cleared=[],applied=[];
 const drafts={
  readLocalDraft:async owner=>owner==='actor-A'?stored:null,
  clearLocalDraft:async(...args)=>cleared.push(args),
 };
 let reads=0;
 const denied=await component('TripWorkspace',{props:{id:tripId,actorId:'actor-A'},ports:{drafts,trips:{
  get:async()=>++reads===1?{ok:true,data:snapshot()}:{ok:false,code:'NOT_FOUND',retryable:false},
 }}});
 denied.button('Load current version').props.onClick();denied.render();await denied.settle();
 assert.match(denied.status(),/Trip not found/);
 assert.doesNotMatch(denied.text(),/Saved trip|Saved note|Download private trip/);
 assert.deepEqual(cleared,[]);
 const other=await component('TripWorkspace',{props:{id:tripId,actorId:'actor-B'},ports:{drafts,trips:{
  get:async()=>({ok:false,code:'NOT_FOUND',retryable:false}),
 }}});
 assert.doesNotMatch(other.text(),/Saved trip|Saved note|Owner A recovered note/);
 assert.equal(other.button('Retry local draft with revision check'),undefined);
 assert.deepEqual(cleared,[]);
 const recovered=await component('TripWorkspace',{props:{id:tripId,actorId:'actor-A'},ports:{drafts,trips:{
  get:async()=>({ok:true,data:snapshot()}),
  apply:async(...args)=>{applied.push(args);return{ok:true,data:{...snapshot(),revision:4}}},
 }}});
 recovered.button('Retry local draft with revision check').props.onClick();await recovered.settle();
 assert.deepEqual(applied,[[tripId,3,requestId,stored.command,'actor-A']]);
 assert.deepEqual(cleared,[['actor-A',tripId,requestId]]);
});

for(const [label,value,message] of [
 ['Duration in minutes','0',/duration/],
 ['Duration in minutes','1441',/duration/],
 ['Duration in minutes','1.5',/duration/],
 ['Start minute of day','1440',/start minute/],
]){
 test('Save and leave rejects invalid stop '+label+' '+value+' before journalling', async () => {
  let guard;
  const h=await component('TripWorkspace',{props:{id:tripId},ports:{observeGuard:state=>{guard=state;}}});
  const stop=h.nodes().find(node=>node.type?.name==='StopEditor').props.stop;
  h.nodes().find(node=>node.type?.name==='StopEditor').props.edited({type:'updateStop',id:stop.id,patch:{
   title:stop.title,travellerNote:stop.travellerNote,startMinuteOfDay:label.startsWith('Start')?Number(value):stop.startMinuteOfDay,
   durationMinutes:label.startsWith('Duration')?Number(value):stop.durationMinutes,
  }});
  h.render();await h.settle();
  assert.equal(await guard.saveLatest(),false);
  h.render();await h.settle();
  assert.equal(h.localWrites.length,0);
  assert.equal(h.writes.length,0);
  assert.match(h.status(),message);
 });
}

test('Save and leave journals native-boundary valid stop timing', async () => {
 let guard;
 const h=await component('TripWorkspace',{props:{id:tripId},ports:{observeGuard:state=>{guard=state;}}});
 const stop=h.nodes().find(node=>node.type?.name==='StopEditor').props.stop;
 h.nodes().find(node=>node.type?.name==='StopEditor').props.edited({type:'updateStop',id:stop.id,patch:{
  title:stop.title,travellerNote:stop.travellerNote,startMinuteOfDay:1439,durationMinutes:1440,
 }});
 h.render();await h.settle();
 assert.equal(await guard.saveLatest(),true);
 h.render();await h.settle();
 assert.equal(h.localWrites.length,1);
 assert.equal(h.writes.length,1);
 assert.equal(h.writes[0][3].patch.durationMinutes,1440);
 assert.equal(h.writes[0][3].patch.startMinuteOfDay,1439);
 assert.match(h.status(),/Saved to your account/);
});

test('a definitively rejected command is cleared and does not block a later title edit', async () => {
 const storage=draftStore();
 const applied=[];
 const h=await component('TripWorkspace',{props:{id:tripId},ports:{drafts:storage.drafts,trips:{
  apply:async(...args)=>{applied.push(JSON.parse(JSON.stringify(args)));return applied.length===1
   ?{ok:false,code:'INVALID',retryable:false}
   :{ok:true,data:{...snapshot(),revision:4}};},
 }}});
 await h.edit('Time zone','Asia/Hong_Kong');
 await h.submit(0);
 assert.match(h.status(),/rejected/);
 assert.equal(storage.value,null);
 assert.equal(storage.cleared.length,1);
 await h.edit('Trip title','Later title');
 await h.submit(0);
 assert.equal(applied.length,2);
 assert.notEqual(applied[1][2],applied[0][2]);
 assert.equal(applied[1][3].patch.title,'Later title');
 assert.match(h.status(),/Saved to your account/);
});

test('an ambiguous stop edit stays recoverable and retries its original request', async () => {
 const storage=draftStore();
 const applied=[];
 let guard;
 const h=await component('TripWorkspace',{props:{id:tripId},ports:{observeGuard:state=>{guard=state;},drafts:storage.drafts,trips:{
  apply:async(...args)=>{applied.push(JSON.parse(JSON.stringify(args)));return applied.length===1
   ?{ok:false,code:'UNAVAILABLE',retryable:true}
   :{ok:true,data:{...snapshot(),revision:4}};},
 }}});
 const stop=h.nodes().find(node=>node.type?.name==='StopEditor').props.stop;
 h.nodes().find(node=>node.type?.name==='StopEditor').props.edited({type:'updateStop',id:stop.id,patch:{
  title:stop.title,travellerNote:stop.travellerNote,startMinuteOfDay:600,durationMinutes:30,
 }});
 h.render();await h.settle();
 assert.equal(await guard.saveLatest(),false);
 h.render();await h.settle();
 assert.equal(applied.length,1);
 assert.ok(storage.value);
 assert.equal(storage.cleared.length,0);
 await guard.discard();
 assert.ok(storage.value,'an ambiguous command remains recoverable after leaving');
 h.button('Retry local draft with revision check').props.onClick();await h.settle();
 assert.equal(applied.length,2);
 assert.deepEqual(applied[1],applied[0]);
 assert.equal(storage.value,null);
 assert.equal(storage.cleared.length,1);
});

test('an invalid recovered draft is cleared only by explicit discard', async () => {
 const requestId='44444444-4444-4444-8444-444444444444';
 const storage=draftStore({requestId,baseRevision:3,command:{type:'updateStop',id:'stop',patch:{durationMinutes:0}}});
 const applied=[];
 let guard;
 const h=await component('TripWorkspace',{props:{id:tripId},ports:{observeGuard:state=>{guard=state;},drafts:storage.drafts,trips:{
  apply:async(...args)=>{applied.push(JSON.parse(JSON.stringify(args)));return{ok:true,data:{...snapshot(),revision:4}};},
 }}});
 h.button('Retry local draft with revision check').props.onClick();await h.settle();
 assert.match(h.status(),/duration/);
 assert.equal(applied.length,0);
 assert.ok(storage.value);
 assert.ok(storage.cleared.length===0);
 await guard.discard();
 h.render();await h.settle();
 assert.equal(storage.value,null);
 assert.deepEqual(storage.cleared,[['actor-A',tripId,requestId]]);
 await h.edit('Trip title','After discard');
 await h.submit(0);
 assert.equal(applied.length,1);
 assert.equal(applied[0][3].patch.title,'After discard');
});

test('Load current version refreshes the shelf for the same actor, trip and destination while preserving edits', async () => {
 const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 const destinationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 let reads = 0;
 const h = await component('TripWorkspace', {props: {id: tripId, actorId}, ports: {
  tripGuideMatchingEnabled: true,
  trips: {get: async () => {
   const data = {...snapshot(), destinationId};
   if (++reads === 2) data.days[0].stops[0].placeId = guideId;
   return {ok: true, data};
  }},
 }});
 const shelf = () => h.nodes().find(node => node.type?.name === 'TripIntentGuides').props;
 const before = shelf();
 assert.deepEqual(before.savedPlaceIds, []);
 await h.edit('Trip title', 'Unsaved title');
 h.button('Load current version').props.onClick();
 h.render();
 assert.equal(shelf().refreshKey, before.refreshKey + 1);
 await h.settle();
 assert.equal(reads, 2);
 assert.equal(shelf().actorId, actorId);
 assert.equal(shelf().tripId, tripId);
 assert.equal(shelf().destinationId, destinationId);
 assert.deepEqual(shelf().savedPlaceIds, [guideId]);
 assert.equal(h.field('Trip title').props.value, 'Unsaved title');
 assert.deepEqual(h.navigation, []);
});

test('the account shelf receives shell trip-intent mode changes while staying owner-bound', async () => {
  const actorId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const destinationId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const ports = {
    tripGuideMatchingEnabled: true,
    tripIntentMode: 'public',
    trips: {get: async () => ({ok: true, data: {...snapshot(), destinationId}})},
  };
  const h = await component('TripWorkspace', {props: {id: tripId, actorId}, ports});
  const shelf = () => h.nodes().find(node => node.type?.name === 'TripIntentGuides').props;
  assert.equal(shelf().tripIntentMode, 'public');
  assert.equal(shelf().deviceOnly, false);
  assert.equal(shelf().tripId, tripId);
  assert.equal(shelf().actorId, actorId);
  ports.tripIntentMode = 'pilot';
  h.render();
  await h.settle();
  assert.equal(shelf().tripIntentMode, 'pilot');
  assert.equal(shelf().deviceOnly, false);
  assert.equal(shelf().actorId, actorId);
});

for(const locale of ['en','zh-HK']){
 const label=(en,zh)=>locale==='en'?en:zh;
 test('TC01 '+locale+': unknown create retains original payload and request after form edits',async()=>{
  const h=await component('TripWorkspace',{locale});
  await h.edit(label('Trip title','行程標題'),'Original authored title');await h.submit();
  await h.edit(label('Trip title','行程標題'),'Newer text stays in the form');await h.submit();
  assert.equal(h.writes.length,2);assert.deepEqual(h.writes[1],h.writes[0]);assert.equal(h.field(label('Trip title','行程標題')).props.value,'Newer text stays in the form');
 });
 test('TC02 '+locale+': failed recovery read cannot write or replace unresolved command',async()=>{
  let broken=false;const calls=[];
  const h=await component('TripWorkspace',{locale,props:{id:tripId},ports:{drafts:{readLocalDraft:async()=>{if(broken)throw Error('LOCAL_STORAGE_UNAVAILABLE');return null;},saveLocalDraft:async()=>{if(broken)throw Error('LOCAL_STORAGE_UNAVAILABLE');}},trips:{apply:async(...args)=>{calls.push(args);return{ok:false,code:'UNAVAILABLE',retryable:true};}}}});
  await h.edit(label('Trip title','行程標題'),'Original pending edit');await h.submit();broken=true;
  await h.edit(label('Trip title','行程標題'),'Newer unsent edit');await h.submit();
  assert.equal(calls.length,1);assert.match(h.status(),locale==='en'?/draft.*(read|storage)|recovery/i:/草稿.*讀取|復原/);
  broken=false;await h.edit(label('Trip title','行程標題'),'Original pending edit');await h.submit();assert.equal(calls.length,2);assert.deepEqual(calls[1],calls[0]);
 });
 test('TC02 '+locale+': explicit retry read failure is visible and never invokes a writer',async()=>{
  const h=await component('TripWorkspace',{locale,props:{id:tripId},ports:{drafts:{readLocalDraft:async()=>{throw Error('LOCAL_STORAGE_UNAVAILABLE');}}}});
  h.button(label('Retry local draft with revision check','以版本檢查重試本機草稿')).props.onClick();await h.settle();
  assert.equal(h.writes.length,0);assert.match(h.status(),locale==='en'?/draft.*(read|storage)|recovery/i:/草稿.*讀取|復原/);
 });
 test('TC05 '+locale+': invalid calendar or time zone never writes and preserves authored text',async()=>{
  const h=await component('TripWorkspace',{locale});
  await h.edit(label('Trip title','行程標題'),'  Original authored text  ');await h.edit(label('Time zone','時區'),'Invalid/Timezone');await h.submit();
  assert.equal(h.writes.length,0);assert.match(h.status(),locale==='en'?/time zone/i:/時區/);assert.equal(h.field(label('Trip title','行程標題')).props.value,'  Original authored text  ');
  await h.edit(label('Time zone','時區'),'Asia/Tokyo');await h.edit(label('Start date (optional)','開始日期（可選）'),'2030-02-31');await h.submit();
  assert.equal(h.writes.length,0);assert.match(h.status(),locale==='en'?/date/i:/日期/);
 });
 test('TC05 '+locale+': definite INVALID is distinct from unknown and permits corrected submission',async()=>{
  const writes=[];const h=await component('TripWorkspace',{locale,ports:{trips:{create:async(...args)=>{writes.push(args);return{ok:false,code:'INVALID',retryable:false};}}}});
  await h.edit(label('Trip title','行程標題'),'Original');await h.submit();assert.match(h.status(),locale==='en'?/invalid|check/i:/檢查|無效/);assert.doesNotMatch(h.status(),locale==='en'?/not confirmed/i:/未確認/);
  await h.edit(label('Trip title','行程標題'),'Corrected');await h.submit();assert.notEqual(writes[0][1],writes[1][1]);
 });
 test('TC06 '+locale+': details edit and older acknowledgement do not claim newer edits saved',async()=>{
  let finish;const h=await component('TripWorkspace',{locale,props:{id:tripId},ports:{trips:{apply:()=>new Promise(r=>finish=r)}}});
  await h.edit(label('Time zone','時區'),'Asia/Hong_Kong');assert.match(h.status(),locale==='en'?/not.*saved|pending/i:/尚未保存|待保存/);
  await h.submit();await h.edit(label('Trip title','行程標題'),'Newer title');finish({ok:true,data:{...snapshot(),revision:4}});await h.settle();
  assert.match(h.status(),locale==='en'?/newer|pending|not.*saved/i:/新.*待|尚未保存/);assert.equal(h.field(label('Trip title','行程標題')).props.value,'Newer title');
 });
 test('TC06 '+locale+': a delayed draft read cannot acknowledge a title entered after Save',async()=>{
  const read=Promise.withResolvers();
  let guard;
  const h=await component('TripWorkspace',{locale,props:{id:tripId},ports:{
   observeGuard:state=>{guard=state;},
   drafts:{readLocalDraft:()=>read.promise},
  }});
  const titleLabel=label('Trip title','行程標題');
  await h.edit(titleLabel,'Title in the submitted command');await h.submit();
  assert.equal(guard.busy,true);
  assert.equal(h.writes.length,0);
  await h.edit(titleLabel,'Newer title still in the editor');
  read.resolve(null);await h.settle();
  assert.equal(h.writes[0][3].patch.title,'Title in the submitted command');
  assert.equal(h.field(titleLabel).props.value,'Newer title still in the editor');
  assert.equal(guard.busy,false);
  assert.equal(guard.dirty,true);
 });
 test('TC04 '+locale+': validated fromGuide survives create ACK and resets on invalidation',async()=>{
  const h=await component('TripWorkspace',{locale,search:'fromGuide='+guideId,ports:{trips:{create:async()=>({ok:true,data:snapshot()})}}});
  await h.edit(label('Trip title','行程標題'),'New trip');await h.submit();
  assert.ok(h.navigation.includes('/'+locale+'/trips/'+tripId+'?fromGuide='+guideId));assert.ok(h.nodes().some(n=>n.type==='a'&&n.props.href==='/'+locale+'/g/'+guideId));
  await h.invalidate('actor-B');assert.ok(!h.nodes().some(n=>n.type==='a'&&n.props.href==='/'+locale+'/g/'+guideId));
  await h.props({actorId:'actor-B'});assert.ok(!h.nodes().some(n=>n.type==='a'&&n.props.href==='/'+locale+'/g/'+guideId));
 });
}
test('TC04 rejects external, malformed, duplicated and non-UUID originating guide context',async()=>{
 for(const search of ['fromGuide=https://evil.test','fromGuide=../../secret','fromGuide=summary-slug','fromGuide='+guideId+'&fromGuide='+guideId]){
  const h=await component('TripWorkspace',{search});assert.ok(!h.nodes().some(n=>n.type==='a'&&String(n.props.href).includes('/g/')));
 }
});
for(const [name,props,label]of [
 ['DayEditor',{day:snapshot().days[0]},'Day offset (first day is 0)'],
 ['StopEditor',{stop:snapshot().days[0].stops[0],dayId:'day',days:snapshot().days},'Start minute of day (0–1439)'],
 ['StopEditor',{stop:snapshot().days[0].stops[0],dayId:'day',days:snapshot().days},'Duration in minutes']
])test('TC06 '+label+' marks an actual child edit unsaved',async()=>{
 let edits=0;const h=await component(name,{props:{...props,edited:()=>edits++,save:async()=>true}});await h.edit(label,'1');assert.equal(edits,1);
});
for(const bad of ['2030-02-31','2030-13-01','2030-2-01','not-a-date'])test('TC05 import preview rejects calendar date '+bad,()=>{
 const input={ownerId:'local',purpose:'personal',title:'  Authored text  ',timezone:'Asia/Tokyo',startDate:bad,days:[{stops:[{title:'Stop',travellerNote:'Private',startMinuteOfDay:0,durationMinutes:null}]}]};
 const result=previewLocalImport(input,'local');assert.deepEqual(result,{ok:false,reason:'date'});
});
test('TC05 import preview rejects an unknown zone without defaulting it',()=>{
 assert.deepEqual(previewLocalImport({ownerId:'local',purpose:'personal',title:'Authored',timezone:'Invalid/Timezone',startDate:null,days:[{stops:[{title:'Stop'}]}]},'local'),{ok:false,reason:'timezone'});
});
test('TC05 valid leap date, null date, authored whitespace and minute zero remain intact',()=>{
 const input={ownerId:'local',purpose:'personal',title:'  Authored  ',timezone:'Asia/Tokyo',startDate:'2032-02-29',days:[{stops:[{title:'  Stop  ',travellerNote:'  Private  ',startMinuteOfDay:0,durationMinutes:null}]}]};
 const r=previewLocalImport(input,'local');assert.equal(r.ok,true);assert.equal(r.payload.startDate,'2032-02-29');assert.equal(r.payload.title,'  Authored  ');assert.equal(r.payload.days[0].stops[0].startMinuteOfDay,0);assert.equal(r.payload.days[0].stops[0].durationMinutes,null);
 assert.equal(previewLocalImport({...input,startDate:null},'local').payload.startDate,null);
});


for(const locale of ['en','zh-HK']){
 const label=(en,zh)=>locale==='en'?en:zh;
 test('TC05 '+locale+': local import preview explains invalid date and zone without confirming a write',async()=>{
  for(const patch of [{startDate:'2030-02-31'},{timezone:'Invalid/Timezone'}]){
   const h=await component('ImportPreview',{locale,ports:{demoTrips:[{id:'demo',ownerId:'local',purpose:'personal',title:'Draft',timezone:'UTC',startDate:null,days:[{stops:[{title:'Place'}]}],...patch}]}});
   h.button(label('Preview this device’s current demo account','預覽此裝置目前的示範帳戶')).props.onClick();h.render();h.button('Draft').props.onClick();h.render();
   assert.equal(h.button(label('Confirm import to this account','確認匯入此帳戶')),undefined);assert.match(h.text(),patch.timezone?(locale==='en'?/time zone/i:/時區/):(locale==='en'?/date/i:/日期/));
  }
 });
 test('TC05 '+locale+': definite import INVALID is explained separately from an unknown import',async()=>{
  const h=await component('ImportPreview',{locale,ports:{demoTrips:[{id:'demo',ownerId:'local',purpose:'personal',title:'Draft',timezone:'UTC',days:[{stops:[{title:'Place'}]}]}],request:async()=>({ok:false,code:'INVALID',retryable:false})}});
  h.button(label('Preview this device’s current demo account','預覽此裝置目前的示範帳戶')).props.onClick();h.render();h.button('Draft').props.onClick();h.render();await h.button(label('Confirm import to this account','確認匯入此帳戶')).props.onClick();h.render();
  assert.match(h.text(),locale==='en'?/invalid|check/i:/檢查|無效/);assert.doesNotMatch(h.text(),locale==='en'?/Import was not confirmed/i:/未確認匯入/);
 });
}
test('TC01 import pins original source and request while the result is unknown',async()=>{
 const calls=[];const h=await component('ImportPreview',{ports:{demoTrips:[{id:'demo-A',ownerId:'local',purpose:'personal',title:'Draft A',timezone:'UTC',days:[{stops:[{title:'A'}]}]},{id:'demo-B',ownerId:'local',purpose:'personal',title:'Draft B',timezone:'UTC',days:[{stops:[{title:'B'}]}]}],request:async(...args)=>{calls.push(JSON.parse(JSON.stringify(args)));return{ok:false,code:'UNAVAILABLE',retryable:true};}}});
 h.button('Preview this device’s current demo account').props.onClick();h.render();h.button('Draft A').props.onClick();h.render();await h.button('Confirm import to this account').props.onClick();h.render();
 assert.equal(h.button('Draft B').props.disabled,true);
 await h.button('Confirm import to this account').props.onClick();h.render();assert.equal(calls.length,2);assert.deepEqual(calls[1],calls[0]);
});
test('TC02 failed device reread cannot unlock import of an older preview',async()=>{
 let broken=false;const h=await component('ImportPreview',{ports:{demoTrips:[{id:'demo',ownerId:'local',purpose:'personal',title:'Draft',timezone:'UTC',days:[{stops:[{title:'A'}]}]}],readGuestTrips:async()=>{if(broken)throw Error('LOCAL_STORAGE_UNAVAILABLE');return[];}}});
 h.button('Preview this device’s current demo account').props.onClick();h.render();h.button('Draft').props.onClick();h.render();broken=true;await h.button('Show saved trips').props.onClick();h.render();
 const confirm=h.button('Confirm import to this account');assert.ok(!confirm||confirm.props.disabled);assert.equal(h.writes.length,0);
});
test('TC02 deleting cannot bypass failed recovery read',async()=>{
 const h=await component('TripWorkspace',{props:{id:tripId},ports:{drafts:{readLocalDraft:async()=>{throw Error('LOCAL_STORAGE_UNAVAILABLE');}}}});
 await h.edit('Trip title','Pending');await h.submit();h.button('Delete trip').props.onClick();await h.settle();assert.equal(h.writes.length,0);
});
test('a pending trip deletion is not presented as an unsaved-edit navigation guard',async()=>{
 const removal=Promise.withResolvers();let guard;
 const h=await component('TripWorkspace',{props:{id:tripId},ports:{observeGuard:state=>{guard=state;},trips:{remove:()=>removal.promise}}});
 assert.equal(guard.dirty,false);assert.equal(guard.busy,false);
 h.button('Delete trip').props.onClick();await h.settle();
 assert.equal(guard.dirty,false);assert.equal(guard.busy,false);
 removal.resolve({ok:false,code:'UNAVAILABLE',retryable:true});await h.settle();
 assert.equal(guard.busy,false);
});
test('an account switch clears a pending deletion exclusion from later busy-operation guards',async()=>{
 const removal=Promise.withResolvers(),saving=Promise.withResolvers();let guard;
 const h=await component('TripWorkspace',{props:{id:tripId},ports:{observeGuard:state=>{guard=state;},trips:{remove:()=>removal.promise,apply:()=>saving.promise}}});
 h.button('Delete trip').props.onClick();await h.settle();assert.equal(guard.busy,false);
 await h.props({actorId:'actor-B'});
 await h.edit('Trip title','New actor pending save');await h.submit();
 assert.equal(guard.busy,true);
 saving.resolve({ok:true,data:{...snapshot(),title:'New actor pending save',revision:4}});await h.settle();
 removal.resolve({ok:false,code:'UNAVAILABLE',retryable:true});await h.settle();
 assert.equal(guard.busy,false);
});
test('TC02 failed current-version read does not authorize conflict reapply',async()=>{
 let reads=0;const calls=[],stored={command:{type:'updateStop',id:'stop',patch:{travellerNote:'Pending'}},requestId:'33333333-3333-4333-8333-333333333333',baseRevision:3};
 const h=await component('TripWorkspace',{props:{id:tripId},ports:{drafts:{readLocalDraft:async()=>stored},trips:{get:async()=>++reads===1?{ok:true,data:snapshot()}:{ok:false,code:'UNAVAILABLE',retryable:true},apply:async(...args)=>{calls.push(args);return{ok:false,code:'CONFLICT',retryable:false};}}}});
 const save=h.nodes().find(n=>n.type?.name==='StopEditor').props.save;await save(stored.command);h.render();h.button('Load current version').props.onClick();h.render();await h.settle();await h.nodes().find(n=>n.type?.name==='StopEditor').props.save({type:'updateStop',id:'stop',patch:{travellerNote:'Changed input'}});assert.equal(calls.length,1);
});


test('TC02 account change releases only the old device read lease',async()=>{
 const reads=[];const h=await component('ImportPreview',{ports:{readGuestTrips:()=>new Promise(resolve=>reads.push(resolve))}});
 h.button('Show saved trips').props.onClick();h.render();assert.equal(reads.length,1);
 await h.props({actorId:'actor-B'});
 assert.equal(h.button('Show saved trips').props.disabled,false,'a new actor must be able to start a fresh read');
 h.button('Show saved trips').props.onClick();h.render();assert.equal(reads.length,2);
 reads[0]([]);await h.settle();assert.equal(h.button('Show saved trips').props.disabled,true,'old completion cannot unlock the current read');
 reads[1]([]);await h.settle();assert.equal(h.button('Show saved trips').props.disabled,false);assert.equal(h.writes.length,0);
});
test('TC04 old create acknowledgement cannot restore guide context or navigate after account change',async()=>{
 let finish;const h=await component('TripWorkspace',{search:'fromGuide='+guideId,ports:{trips:{create:()=>new Promise(r=>finish=r)}}});
 await h.edit('Trip title','Original');await h.submit();await h.invalidate('actor-B');await h.props({actorId:'actor-B'});
 finish({ok:true,data:snapshot()});await h.settle();assert.ok(!h.navigation.some(n=>typeof n==='string'&&n.includes('/trips/'+tripId)));assert.ok(!h.nodes().some(n=>n.type==='a'&&String(n.props.href).includes('/g/')));
});
test('TC04 a newly mounted trip detail uses the acknowledged guide route without an adoption write',async()=>{
 const h=await component('TripWorkspace',{props:{id:tripId},search:'fromGuide='+guideId});
 assert.ok(h.nodes().some(n=>n.type==='a'&&n.props.href==='/en/g/'+guideId));assert.equal(h.writes.length,0);
});
test('TC06 stop timing preserves midnight zero and an unset duration in the submitted command',async()=>{
 const calls=[];const h=await component('StopEditor',{props:{stop:snapshot().days[0].stops[0],dayId:'day',days:snapshot().days,edited(){},save:async c=>{calls.push(c);return true;}}});
 await h.edit('Duration in minutes','');await h.submit();assert.equal(calls[0].patch.startMinuteOfDay,0);assert.equal(calls[0].patch.durationMinutes,null);
 await h.edit('Start minute of day (0–1439)','');await h.submit();assert.equal(calls[1].patch.startMinuteOfDay,null);
});


test('TC06 saving a stop cannot label unsent trip details saved',async()=>{
 const h=await component('TripWorkspace',{props:{id:tripId}});
 await h.edit('Trip title','Authored unsent details');
 const save=h.nodes().find(n=>n.type?.name==='StopEditor').props.save;
 await save({type:'updateStop',id:'stop',patch:{travellerNote:'Submitted note'}});h.render();await h.settle();
 assert.equal(h.field('Trip title').props.value,'Authored unsent details');
 assert.match(h.status(),/not.*saved|pending/i);
});


// P2 #2: only an acknowledged request authored in this tab owns an edit generation.
async function restoredPatch(locale,route){
 const label=(en,zh)=>locale==='en'?en:zh;
 const command={type:'patchTrip',patch:{title:'OLD device title',startDate:null,timezone:'Asia/Tokyo'}};
 const requestId='33333333-3333-4333-8333-333333333333';
 let draft={command,requestId,baseRevision:3},server=snapshot();const calls=[],cleared=[];
 const h=await component('TripWorkspace',{locale,props:{id:tripId},ports:{
  drafts:{readLocalDraft:async()=>draft,clearLocalDraft:async(...args)=>{cleared.push(args);draft=null;}},
  trips:{get:async()=>({ok:true,data:server}),apply:async(...args)=>{calls.push(JSON.parse(JSON.stringify(args)));server={...snapshot(),...command.patch,revision:4};return{ok:true,data:server};}}
 }});
 await h.edit(label('Trip title','行程標題'),'  NEW unsent title  ');
 await h.edit(label('Start date (optional)','開始日期（可選）'),'2032-02-29');
 await h.edit(label('Time zone','時區'),'Asia/Hong_Kong');
 if(route==='explicit retry'){h.button(label('Retry local draft with revision check','以版本檢查重試本機草稿')).props.onClick();await h.settle();}
 else{await h.nodes().find(n=>n.type?.name==='StopEditor').props.save(command);h.render();await h.settle();}
 assert.deepEqual(calls,[[tripId,3,requestId,{type:'patchTrip',patch:{title:'OLD device title',startDate:null,timezone:'Asia/Tokyo'}},'actor-A']]);
 assert.deepEqual(h.localWrites,[['actor-A',tripId,3,{type:'patchTrip',patch:{title:'OLD device title',startDate:null,timezone:'Asia/Tokyo'}},requestId,false]]);
 assert.deepEqual(cleared,[['actor-A',tripId,requestId]]);
 return h;
}
for(const locale of ['en','zh-HK']){
 const label=(en,zh)=>locale==='en'?en:zh;
 for(const route of ['explicit retry','direct apply']){
  test('P2 #2 '+locale+' '+route+': restored ACK does not claim unsent details are saved',async()=>{
   const h=await restoredPatch(locale,route);
   assert.match(h.status(),locale==='en'?/not.*saved|pending/i:/尚未保存|待保存/);
   assert.notEqual(h.status(),label('Saved to your account','已保存至你的帳戶'));
  });
  test('P2 #2 '+locale+' '+route+': current-version reload retains unsent title, date and zone after restored ACK',async()=>{
   const h=await restoredPatch(locale,route);
   h.button(label('Load current version','載入目前版本')).props.onClick();h.render();await h.settle();
   assert.equal(h.field(label('Trip title','行程標題')).props.value,'  NEW unsent title  ');
   assert.equal(h.field(label('Start date (optional)','開始日期（可選）')).props.value,'2032-02-29');
   assert.equal(h.field(label('Time zone','時區')).props.value,'Asia/Hong_Kong');
  });
  test('P2 #2 '+locale+' '+route+': matching in-tab request still clears its acknowledged edits',async()=>{
   let draft=null,reads=0;const calls=[];
   const h=await component('TripWorkspace',{locale,props:{id:tripId},ports:{
    drafts:{readLocalDraft:async()=>draft,saveLocalDraft:async(_owner,_id,baseRevision,command,requestId)=>{draft={baseRevision,command,requestId};},clearLocalDraft:async()=>{draft=null;}},
    trips:{get:async()=>({ok:true,data:++reads===1?snapshot():{...snapshot(),title:'Latest account title',revision:5}}),apply:async(...args)=>{calls.push(JSON.parse(JSON.stringify(args)));return calls.length===1?{ok:false,code:'UNAVAILABLE',retryable:true}:{ok:true,data:{...snapshot(),title:'Submitted in this tab',revision:4}};}}
   }});
   await h.edit(label('Trip title','行程標題'),'Submitted in this tab');await h.submit();
   if(route==='explicit retry'){h.button(label('Retry local draft with revision check','以版本檢查重試本機草稿')).props.onClick();await h.settle();}else await h.submit();
   assert.equal(calls.length,2);assert.deepEqual(calls[1],calls[0]);assert.equal(h.status(),label('Saved to your account','已保存至你的帳戶'));
   h.button(label('Load current version','載入目前版本')).props.onClick();h.render();await h.settle();
   assert.equal(h.field(label('Trip title','行程標題')).props.value,'Latest account title');
  });
 }
 const guest={id:'guest-trip',ownerId:'guest-device',purpose:'personal',title:'  Authored guest trip  ',timezone:'Asia/Tokyo',startDate:null,source:{guideId,version:1},days:[{offset:0,title:'Day',stops:[{title:'Place',travellerNote:'  Private authored note  ',startMinuteOfDay:0,durationMinutes:null,source:{guideId,version:1}}]}],pendingPhotos:[]};
 const demoTrip={id:'demo-current',ownerId:'local',purpose:'personal',title:'Fresh demo trip',timezone:'UTC',startDate:null,days:[{offset:0,title:'Day',stops:[{title:'Demo place',travellerNote:'Demo note',startMinuteOfDay:0,durationMinutes:null}]}],pendingPhotos:[]};
 test('P2 #4 '+locale+': successful demo read cannot revive a guest preview after a failed guest reread',async()=>{
  let broken=false;const original=JSON.stringify(guest),calls=[];
  const h=await component('ImportPreview',{locale,ports:{demoTrips:[demoTrip],readGuestTrips:async()=>{if(broken)throw Error('LOCAL_STORAGE_UNAVAILABLE');return[guest];},request:async(...args)=>{calls.push(JSON.parse(JSON.stringify(args)));return{ok:false,code:'UNAVAILABLE',retryable:true};}}});
  await h.button(label('Show saved trips','顯示已儲存的行程')).props.onClick();h.render();h.button(label('Review for account import','核對匯入帳戶')+' · '+guest.title).props.onClick();h.render();
  broken=true;await h.button(label('Show saved trips','顯示已儲存的行程')).props.onClick();h.render();
  assert.equal(h.button(label('Confirm import to this account','確認匯入此帳戶')),undefined);
  h.button(label('Preview this device’s current demo account','預覽此裝置目前的示範帳戶')).props.onClick();h.render();
  const stale=h.button(label('Confirm import to this account','確認匯入此帳戶'));
  if(stale&&!stale.props.disabled){await stale.props.onClick();h.render();}
  assert.equal(calls.length,0,'an unrelated demo read must not enable the old guest import');
  const oldGuest=h.button(label('Review for account import','核對匯入帳戶')+' · '+guest.title);assert.ok(!oldGuest||oldGuest.props.disabled,'the failed guest source must not be selectable through its old list');
  h.button(demoTrip.title).props.onClick();h.render();
  assert.equal(h.button(label('Confirm import to this account','確認匯入此帳戶')).props.disabled,false);
  await h.button(label('Confirm import to this account','確認匯入此帳戶')).props.onClick();h.render();
  assert.equal(calls.length,1);assert.equal(calls[0][0],'/api/trips/import');assert.equal(calls[0][1],'POST');assert.equal(calls[0][2].sourceId,'local:local:demo-current');
  assert.deepEqual(calls[0][2].payload,{title:'Fresh demo trip',timezone:'UTC',startDate:null,days:[{offset:0,title:'Day',stops:[{title:'Demo place',travellerNote:'Demo note',startMinuteOfDay:0,durationMinutes:null}]}],pendingPhotos:[]});
  assert.equal(JSON.stringify(guest),original,'source switching must retain the authored device copy');
 });
 test('P2 #4 '+locale+': unknown guest import keeps its exact source, payload and request across source-switch attempts',async()=>{
  let reads=0;const calls=[],original=JSON.stringify(guest);
  const h=await component('ImportPreview',{locale,ports:{demoTrips:[demoTrip],readGuestTrips:async()=>{reads++;return[guest];},request:async(...args)=>{calls.push(JSON.parse(JSON.stringify(args)));return{ok:false,code:'UNAVAILABLE',retryable:true};}}});
  await h.button(label('Show saved trips','顯示已儲存的行程')).props.onClick();h.render();h.button(label('Review for account import','核對匯入帳戶')+' · '+guest.title).props.onClick();h.render();
  await h.button(label('Confirm import to this account','確認匯入此帳戶')).props.onClick();h.render();
  for(const source of [label('Show saved trips','顯示已儲存的行程'),label('Preview this device’s current demo account','預覽此裝置目前的示範帳戶')]){assert.equal(h.button(source).props.disabled,true);await h.button(source).props.onClick();h.render();}
  assert.equal(reads,1);assert.equal(calls[0][2].sourceId,'local:guest-device:guest-trip');assert.match(calls[0][2].requestId,/^[0-9a-f-]{36}$/i);
  assert.deepEqual(calls[0][2].payload,{title:'  Authored guest trip  ',timezone:'Asia/Tokyo',startDate:null,days:[{offset:0,title:'Day',stops:[{title:'Place',travellerNote:'  Private authored note  ',startMinuteOfDay:0,durationMinutes:null}]}],pendingPhotos:[]});
  await h.button(label('Confirm import to this account','確認匯入此帳戶')).props.onClick();h.render();
  assert.equal(calls.length,2);assert.deepEqual(calls[1],calls[0]);assert.equal(JSON.stringify(guest),original);
 });
}

for(const locale of ['en','zh-HK'])test('CI restored offline receipt '+locale+': a fresh page with no newer edits confirms the acknowledged command saved',async()=>{
 const label=(en,zh)=>locale==='en'?en:zh,requestId='88888888-8888-4888-8888-888888888888';
 const command={type:'updateStop',id:'stop',patch:{travellerNote:'Recovered offline note A'}};let stored={requestId,baseRevision:3,command};const calls=[],cleared=[];
 const server=snapshot();server.revision=4;server.days[0].stops[0].travellerNote='Recovered offline note A';
 const h=await component('TripWorkspace',{locale,props:{id:tripId},ports:{drafts:{readLocalDraft:async()=>stored,clearLocalDraft:async(...args)=>{cleared.push(args);stored=null;}},trips:{apply:async(...args)=>{calls.push(JSON.parse(JSON.stringify(args)));return{ok:true,data:server};}}}});
 // Reload initialized a fresh UI. No authored field has changed since this page loaded.
 h.button(label('Retry local draft with revision check','以版本檢查重試本機草稿')).props.onClick();await h.settle();
 assert.deepEqual(calls,[[tripId,3,requestId,command,'actor-A']]);
 assert.deepEqual(cleared,[['actor-A',tripId,requestId]]);
 assert.equal(h.status(),label('Saved to your account','已保存至你的帳戶'));
 assert.equal(stored,null);assert.equal(h.field(label('Trip title','行程標題')).props.value,'Saved trip');
});

for(const locale of ['en','zh-HK'])for(const flow of ['in-flight ACK','unknown retry ACK'])test('Create receipt '+locale+' '+flow+': a confirmed trip never navigates away from newer unsent input',async()=>{
 const label=(en,zh)=>locale==='en'?en:zh,calls=[];let finish;
 const h=await component('TripWorkspace',{locale,search:'fromGuide='+guideId,ports:{trips:{create:async(...args)=>{calls.push(JSON.parse(JSON.stringify(args)));if(flow==='unknown retry ACK'&&calls.length===1)return{ok:false,code:'UNAVAILABLE',retryable:true};return new Promise(resolve=>{finish=resolve;});}}}});
 await h.edit(label('Trip title','行程標題'),'Confirmed create A');await h.submit();
 await h.edit(label('Trip title','行程標題'),'  Newer unsent trip B  ');
 await h.edit(label('Start date (optional)','開始日期（可選）'),'2032-02-29');
 await h.edit(label('Time zone','時區'),'Asia/Hong_Kong');
 if(flow==='unknown retry ACK')await h.submit();
 assert.equal(typeof finish,'function');finish({ok:true,data:{...snapshot(),title:'Confirmed create A'}});await h.settle();
 assert.equal(h.navigation.length,0,'a late create ACK cannot automatically discard newer input through navigation');
 assert.equal(h.field(label('Trip title','行程標題')).props.value,'  Newer unsent trip B  ');
 assert.equal(h.field(label('Start date (optional)','開始日期（可選）')).props.value,'2032-02-29');
 assert.equal(h.field(label('Time zone','時區')).props.value,'Asia/Hong_Kong');
 assert.match(h.status(),locale==='en'?/newer.*not.*saved/i:/較新.*尚未保存/);
 assert.ok(h.nodes().some(node=>node.type==='a'&&node.props.href==='/'+locale+'/trips/'+tripId+'?fromGuide='+guideId),'the confirmed trip is explicitly reachable with original guide context');
 assert.equal(calls.length,flow==='in-flight ACK'?1:2);if(calls.length===2)assert.deepEqual(calls[1],calls[0]);
 await h.invalidate('actor-B');assert.ok(!h.nodes().some(node=>node.type==='a'&&node.props.href.includes(tripId)),'account invalidation hides the confirmed private trip link');
});

for(const locale of ['en','zh-HK']){
 const label=(en,zh)=>locale==='en'?en:zh;
 test('Receipt read fence '+locale+': older initial list cannot remove a confirmed create link or newer-input warning',async()=>{
  let listDone,createDone;const h=await component('TripWorkspace',{locale,search:'fromGuide='+guideId,ports:{trips:{list:()=>new Promise(resolve=>{listDone=resolve;}),create:()=>new Promise(resolve=>{createDone=resolve;})}}});
  await h.edit(label('Trip title','行程標題'),'Confirmed create A');await h.submit();await h.edit(label('Trip title','行程標題'),'Newer unsent B');createDone({ok:true,data:{...snapshot(),title:'Confirmed create A'}});await h.settle();
  const receipt=()=>h.nodes().some(node=>node.type==='a'&&node.props.href==='/'+locale+'/trips/'+tripId+'?fromGuide='+guideId);
  assert.equal(receipt(),true);const status=h.status();listDone({ok:true,data:{items:[],nextCursor:null}});await h.settle();
  assert.equal(receipt(),true,'an older list cannot hide the server-confirmed receipt');assert.equal(h.status(),status);assert.equal(h.field(label('Trip title','行程標題')).props.value,'Newer unsent B');
 });
 test('Receipt read fence '+locale+': older current-version read cannot overwrite a confirmed edit or its saved status',async()=>{
  let reads=0,readDone;const h=await component('TripWorkspace',{locale,props:{id:tripId},ports:{trips:{get:()=>++reads===1?Promise.resolve({ok:true,data:snapshot()}):new Promise(resolve=>{readDone=resolve;}),apply:async()=>({ok:true,data:{...snapshot(),title:'Acknowledged title',revision:4}})}}});
  h.button(label('Load current version','載入目前版本')).props.onClick();h.render();await h.settle();await h.edit(label('Trip title','行程標題'),'Acknowledged title');await h.submit();assert.equal(h.status(),label('Saved to your account','已保存至你的帳戶'));
  readDone({ok:true,data:snapshot()});await h.settle();assert.equal(h.field(label('Trip title','行程標題')).props.value,'Acknowledged title');assert.equal(h.status(),label('Saved to your account','已保存至你的帳戶'));
 });
}


for(const locale of ['en','zh-HK']){
 const label=(en,zh)=>locale==='en'?en:zh;
 test('Creation unknown '+locale+': later INVALID cannot release an earlier unconfirmed payload',async()=>{
  const calls=[],clears=[];
  const h=await component('TripWorkspace',{locale,ports:{
   trips:{create:async(...args)=>{calls.push(args);return{ok:false,code:calls.length===1?'UNAVAILABLE':'INVALID',retryable:calls.length===1};}},
   drafts:{clearRejectedCreation:async(...args)=>clears.push(args)}
  }});
  await h.edit(label('Trip title','行程標題'),'Original unknown');await h.submit();
  await h.edit(label('Trip title','行程標題'),'Newer unsent');await h.submit();await h.submit();
  assert.equal(calls.length,3);assert.deepEqual(calls[1],calls[0]);assert.deepEqual(calls[2],calls[0]);assert.equal(clears.length,0);
  assert.equal(h.field(label('Trip title','行程標題')).props.value,'Newer unsent');
 });
 test('Creation rejected '+locale+': failed journal release cannot unlock or replace the request',async()=>{
  const calls=[];let releases=0;
  const h=await component('TripWorkspace',{locale,ports:{
   trips:{create:async(...args)=>{calls.push(args);return{ok:false,code:'INVALID',retryable:false};}},
   drafts:{clearRejectedCreation:async()=>{releases++;throw Error('LOCAL_STORAGE_UNAVAILABLE');}}
  }});
  await h.edit(label('Trip title','行程標題'),'Original rejected');await h.submit();
  assert.equal(releases,1);await h.edit(label('Trip title','行程標題'),'Corrected');await h.submit();
  assert.equal(calls.length,2);assert.deepEqual(calls[1],calls[0]);
 });
}
