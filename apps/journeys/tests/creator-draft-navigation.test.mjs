import * as travellerCopyModule from '../lib/studio/traveller-copy.ts';
import * as fieldDirections from '../lib/walks/field-directions.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as operations from '../lib/creators/editor-operations.ts';
import {safeAppDestination} from '../lib/trips/draft-navigation.ts';

const source=await readFile(new URL('../app/travel/CreatorWorkspace.tsx',import.meta.url),'utf8');
const compiled=await transform(source+'\nexport {CreatorEditor};',{loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'});
const guardSource=await readFile(new URL('../app/travel/UnsavedDraftGuard.tsx',import.meta.url),'utf8');
const compiledGuard=await transform(guardSource,{loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'});

// Execute the real provider with native replacement semantics. There is no Next
// history wrapper here to copy __NA or repair state before the guard sees it.
function providerHistory(initial){
 const effects=[],cleanups=[],location=new URL('https://journeys.invalid/en/studio/guides/new');
 const history={state:structuredClone(initial),pushState:write,replaceState:write};
 function write(data,_unused,url){this.state=structuredClone(data);if(url!=null)location.href=new URL(url,location).href;}
 const react={createContext:()=>({Provider:'provider'}),useRef:current=>({current}),useState:initial=>[initial,()=>{}],useCallback:fn=>fn,useMemo:fn=>fn(),useInsertionEffect:fn=>effects.push(fn),useEffect:()=>{}};
 const jsx=(type,props)=>({type,props}),module={exports:{}};
 runInContext(compiledGuard.code,createContext({module,exports:module.exports,crypto,URL,location,history,
  window:{history,addEventListener(){},removeEventListener(){}},require:name=>{
   if(name==='react')return react;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
   if(name==='./CreatorContentStatus')return{CreatorContentStatus:()=>null};if(name==='./DraftAttestation')return{DraftAttestation:()=>null};if(name==='./CreatorAvatar')return{CreatorAvatar:()=>null};if(name==='./CreatorPerformance')return{CreatorPerformance:()=>null};if(name==='./AvailabilityPanel')return{AvailabilityPanel:()=>null};if(name==='./GuidePricePanel')return{GuidePricePanel:()=>null};
    if(name==='../../lib/creators/profile-draft')return{clearProfileDraft(){},cleanProfile:profile=>profile,profileByteLength:()=>0,profileWithinLimits:()=>true,readProfileDraft:()=>null,writeProfileDraft:()=>({savedAt:''}),draftSavedLabel:()=>''};
    if(name==='../../lib/creators/identity')return{checkIdentity:()=>({ok:true,displayName:'',handle:''}),identityMessage:()=>'',normalizeHandle:value=>value};if(name==='./CreatorBookingInbox')return{CreatorBookingInbox:()=>null};if(name==='next/navigation')return{usePathname:()=>location.pathname,useRouter:()=>({push(){}})};
   if(name==='./ui')return{Modal:'modal'};
   if(name==='../../lib/trips/draft-navigation')return{safeAppDestination};
   if(name==='../../lib/studio/traveller-copy')return travellerCopyModule;
   throw Error('Unexpected guard dependency '+name);
  }}));
 module.exports.UnsavedDraftNavigationProvider({children:null});
 for(const effect of effects)cleanups.push(effect());
 return{history,location,unmount(){for(const cleanup of cleanups)cleanup?.();}};
}

const routerState=()=>({__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:{tree:['en',{children:['studio',{}]}],renderedSearch:''},opaque:{retained:true}});
function withoutDraftPosition(state){const{__kinnsoDraftPosition,...rest}=state;return structuredClone(rest);}

test('provider initialization preserves the complete existing native history state',t=>{
 const initial=routerState(),view=providerHistory(initial);t.after(()=>view.unmount());
 assert.deepEqual(withoutDraftPosition(view.history.state),initial);
 assert.equal(typeof view.history.state.__kinnsoDraftPosition.session,'string');
 assert.equal(view.history.state.__kinnsoDraftPosition.index,0);
 assert.equal(view.location.pathname,'/en/studio/guides/new');
});

for(const method of ['pushState','replaceState'])for(const [caller,data] of [['null',null],['undefined',undefined],['partial',{caller:{retained:true}}]])test(`provider ${method} preserves live router state with ${caller} caller data`,t=>{
 const view=providerHistory(routerState());t.after(()=>view.unmount());
 // A later router commit must win over any state captured when the provider
 // mounted. Subsequent app writes must retain its entire opaque router tree.
 const latest={...routerState(),__PRIVATE_NEXTJS_INTERNALS_TREE:{tree:['zh-HK',{children:['explore',{}]}],renderedSearch:'?latest'},extra:'latest'};
 view.history.replaceState(latest,'');
 view.history[method](data,'','/en/studio/guides/saved/edit');
 assert.deepEqual(withoutDraftPosition(view.history.state),{...latest,...data});
 assert.equal(view.history.state.__kinnsoDraftPosition.index,method==='pushState'?1:0);
 assert.equal(view.location.pathname,'/en/studio/guides/saved/edit');
 assert.deepEqual(latest,{...routerState(),__PRIVATE_NEXTJS_INTERNALS_TREE:{tree:['zh-HK',{children:['explore',{}]}],renderedSearch:'?latest'},extra:'latest'},'caller data must not be mutated');
});

for(const method of ['pushState','replaceState'])for(const [caller,metadata] of [
 ['null',{__NA:null,__PRIVATE_NEXTJS_INTERNALS_TREE:null}],
 ['undefined',{__NA:undefined,__PRIVATE_NEXTJS_INTERNALS_TREE:undefined}],
 ['stale',{__NA:false,__PRIVATE_NEXTJS_INTERNALS_TREE:{tree:['old-route',{}]}}],
])test(`provider ${method} keeps router metadata when application data contains ${caller} reserved fields`,t=>{
 const initial=routerState(),view=providerHistory(initial);t.after(()=>view.unmount());
 const data={...metadata,caller:{retained:true}},before=structuredClone(data);
 view.history[method](data,'','?filter=changed');
 assert.deepEqual(withoutDraftPosition(view.history.state),{...initial,caller:{retained:true}});
 assert.deepEqual(data,before,'history stamping must not mutate the caller');
});

for(const method of ['pushState','replaceState'])test(`provider ${method} accepts an authoritative Next router update`,t=>{
 const view=providerHistory(routerState());t.after(()=>view.unmount());
 const next={__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:{tree:['new-route',{}],renderedSearch:'?next'}};
 view.history[method](next,'','?next');
 assert.deepEqual(withoutDraftPosition(view.history.state),{...routerState(),...next});
});

// Match the existing editor tests: run the actual component and command handler,
// holding only transport acknowledgements and React's rendering scheduler.
function editor({actorId=null,sessionStorage,starterQuery,starter,path='studio/guides/new',get=async()=>({ok:false,code:'NOT_FOUND'})}={}){
 const location={pathname:'/en/'+path,search:starterQuery?'?'+starterQuery:''};
 let invalidate;
 const states=[],refs=[],effects=[],writes=[],historyWrites=[],timers=new Map(),listeners=new Map();let cursor=0,tree,guard,leaving=false;
 const blank=()=>({title:'',city:'',summary:'',content:{days:[{offset:0,title:'',stops:[{title:'',description:'',placeId:null,startMinuteOfDay:null,durationMinutes:null}]}]}});
 const hooks={useId:()=>':editor:',useState(initial){const i=cursor++;if(!(i in states))states[i]=typeof initial==='function'?initial():initial;return[states[i],v=>states[i]=typeof v==='function'?v(states[i]):v];},useRef(initial){const i=cursor++;return refs[i]??(refs[i]={current:initial});},useEffect(work,deps){const i=cursor++,old=effects[i];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j])))effects[i]={work,deps,cleanup:old?.cleanup,pending:true};}};
 const jsx=(type,props)=>({type,props}),module={exports:{}};
 runInContext(compiled.code,createContext({module,exports:module.exports,crypto,
  URLSearchParams,document:{},CSS:{escape:key=>key},requestAnimationFrame:()=>{},
  window:{location,sessionStorage,history:{state:{__NA:true,router:{tree:'retained'}},replaceState(...args){historyWrites.push(args);}},addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:(name,fn)=>{if(listeners.get(name)===fn)listeners.delete(name);}},
  setTimeout:fn=>{const id=Symbol();timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),require:name=>{
   if(name==='react')return hooks;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};if(name==='next/link')return{__esModule:true,default:'a'};
   if(name==='./CreatorContentStatus')return{CreatorContentStatus:()=>null};if(name==='./DraftAttestation')return{DraftAttestation:()=>null};if(name==='./CreatorAvatar')return{CreatorAvatar:()=>null};if(name==='./CreatorPerformance')return{CreatorPerformance:()=>null};if(name==='./CreatorBookingInbox')return{CreatorBookingInbox:()=>null};if(name==='next/navigation')return{useRouter:()=>({replace(){}})};
   if(name==='./ui')return{useApp:()=>({t:en=>en,href:path=>'/en/'+path})};
   if(name==='../../lib/creators/contracts')return{emptyDraft:blank,creators:{get,starter,...Object.fromEntries(['save','publish','withdraw'].map(action=>[action,(...args)=>new Promise(resolve=>writes.push({action,args,resolve}))]))}};
   if(name==='./UnsavedDraftGuard')return{useUnsavedDraftGuard:state=>{guard=state;return()=>leaving;}};
   if(name==='../../lib/creators/editor-operations')return operations;
   if(name==='../../lib/creators/handles')return{PLATFORMS:[]};
   if(name==='../../lib/trips/local-drafts')return{subscribeAccountInvalidation(fn){invalidate=fn;return()=>{invalidate=null;};}};
   if(name==='./StarterCoverage')return{StarterCoverage(){throw Error('Coverage requires server inventory');}};
   if(name==='./WorkspaceServiceState'||name==='./CreatorCollaborationTasks')return{};
    if(name==='../../lib/walks/field-directions')return fieldDirections;
    if(name==='./WorldStopPicker')return{suggestedPlace:()=>null};
    if(name==='./WalkScouting')return{WalkScouting:()=>null};
    if(name==='./CreatorWalkRoutes')return{CreatorWalkRoutes:()=>null};
   if(name==='./AvailabilityPanel')return{AvailabilityPanel:()=>null};if(name==='./GuidePricePanel')return{GuidePricePanel:()=>null};
    if(name==='../../lib/creators/profile-draft')return{clearProfileDraft(){},cleanProfile:profile=>profile,profileByteLength:()=>0,profileWithinLimits:()=>true,readProfileDraft:()=>null,writeProfileDraft:()=>({savedAt:''}),draftSavedLabel:()=>''};
    if(name==='../../lib/creators/identity')return{checkIdentity:()=>({ok:true,displayName:'',handle:''}),identityMessage:()=>'',normalizeHandle:value=>value};
    if(name==='../../lib/studio/traveller-copy')return travellerCopyModule;
    throw Error('Unexpected dependency '+name);
  }}));
 function render(){cursor=0;tree=module.exports.CreatorEditor({path,actorId,starterQuery});for(const effect of effects)if(effect?.pending){effect.pending=false;effect.cleanup?.();effect.cleanup=effect.work();}}
 function elements(node){if(arguments.length===0)node=tree;if(!node||typeof node!=='object')return[];return[node,...[node.props?.children].flat(Infinity).flatMap(child=>elements(child))];}
 function title(){return elements().find(e=>e.type==='label'&&e.props.children?.[0]==='Guide title').props.children[1];}
 render();render();
 return {render,elements,writes,historyWrites,location,invalidate:next=>invalidate(next),
  navigate(query){starterQuery=query;location.search='?'+query;render();},pagehide(){listeners.get('pagehide')?.();},setLeaving(value){leaving=value;},continueEditing(){leaving=false;guard.onContinueEditing?.();render();},autosave(){const pending=[...timers.values()];timers.clear();for(const fn of pending)fn();},get guard(){return guard;},get title(){return title().props.value;},edit(value){title().props.onChange({target:{value}});render();},click(label){return elements().find(e=>e.type==='button'&&e.props.children===label).props.onClick();},confirmPublish(){this.click('Publish structured version');this.render();const review=elements().find(e=>e.type==='input'&&e.props.type==='checkbox');review.props.onChange({target:{checked:true}});this.render();return this.click('Confirm publication now');},
  ack(index=0,result){const write=writes[index];write.resolve(result??{ok:true,data:{id:write.args[0],revision:index+1,publishedVersion:0,sourceChanged:false,status:'draft',payload:structuredClone(write.args[3])}});},
  unload(){const event={prevented:false,preventDefault(){this.prevented=true;}};listeners.get('beforeunload')?.(event);return event.prevented;},
  unmount(){for(const effect of effects)effect?.cleanup?.();}
 };
}


function tabStorage(){
 const rows=new Map();
 return {getItem:key=>rows.get(key)??null,setItem:(key,value)=>rows.set(key,value),removeItem:key=>rows.delete(key),rows};
}
const creator='11111111-1111-4111-8111-111111111111';
const settle=()=>new Promise(resolve=>setImmediate(resolve));

const starterQuery = 'starter=kyoto&lang=ja';
const sampleStarter = {
 route:'京都の寺巡り',
 article:{title:'京都の散歩',url:'https://www.kinnso.ai/ja/articles/destinations/kyoto'},
 stops:['清水寺','京都駅'].map(title=>({placeId:crypto.randomUUID(),title,city:'京都'})),
};
const starter = async (query, actorId) => {
 assert.equal(query, starterQuery);
 assert.equal(actorId, creator);
 return {ok:true,data:sampleStarter};
};

test('the article preview is read-only until confirmation, then uses editable manual draft autosave', async()=>{
 const view=editor({actorId:creator,starterQuery,starter});
 await settle();view.render();view.autosave();
 assert.equal(view.title,'');
 assert.equal(view.writes.length,0);
 assert.equal(view.guard.dirty,false);
 assert.ok(view.elements().some(e=>e.type==='a' && e.props.href===sampleStarter.article.url && e.props.children===sampleStarter.article.title));
 await view.click('Start private draft');view.render();
 assert.equal(view.title,sampleStarter.route);
 assert.equal(view.guard.dirty,true);
 assert.ok(!view.elements().some(e=>e.props.children==='Start private draft'));
 view.edit('My own guide');view.autosave();
 assert.equal(view.writes.length,1);
 const {action,args:[id,revision,,payload,actor]}=view.writes[0];
 assert.equal(action,'save');assert.equal(revision,0);assert.equal(actor,creator);
 assert.equal(payload.title,'My own guide');assert.equal(payload.city,'京都');assert.equal(payload.summary,'');
 assert.equal(payload.content.days.length,1);
 const {stops}=payload.content.days[0];
 assert.deepEqual(Array.from(stops,s=>[s.placeId,s.title]),sampleStarter.stops.map(s=>[s.placeId,s.title]));
 assert.equal(new Set(stops.map(s=>s.walkStopId)).size,2);
 assert.ok(stops.every(s=>s.description==='' && s.startMinuteOfDay===null && s.durationMinutes===null));
 assert.ok(!JSON.stringify(payload).includes('https:'));
 view.ack();await settle();view.render();
 assert.equal(view.historyWrites[0][2],'/en/studio/guides/'+id+'/edit');
 assert.equal(view.guard.dirty,false);view.unmount();
});

async function pendingStarter() {
 // Only the acceptance read waits. Navigation can start another preview
 // before this one completes, so it must never replace the pending resolver.
 const acceptance=Promise.withResolvers();
 let reads=0;
 const view=editor({actorId:creator,starterQuery,starter:async()=>
  ++reads===2 ? acceptance.promise : {ok:true,data:sampleStarter}
 });
 await settle();view.render();
 const accept=view.elements().find(e=>e.props.children==='Start private draft').props.onClick;
 const attempt=accept();
 return {view,accept,reads:()=>reads,async complete(result={ok:true,data:structuredClone(sampleStarter)}){
  acceptance.resolve(result);await attempt;view.render();
 }};
}

test('accept verifies once even across a double click and ignores edits made during the check',async()=>{
 const {view,accept,reads,complete}=await pendingStarter();
 await accept();view.render();
 assert.equal(reads(),2);
 assert.equal(view.elements().find(e=>e.props.children==='Checking route…').props.disabled,true);
 view.autosave();assert.equal(view.writes.length,0);
 view.edit('My intervening edit');
 await complete();view.autosave();
 assert.equal(view.title,'My intervening edit');
 assert.equal(view.writes[0].args[3].content.days[0].stops[0].placeId,null);
 view.unmount();
});

for(const [label,change] of [
 ['edition',data=>{data.article.url=data.article.url.replace('/ja/','/en/');}],
 ['route title',data=>{data.route='New route';}],
 ['place identity',data=>{data.stops[0].placeId=crypto.randomUUID();}],
 ['stop order',data=>data.stops.reverse()],
 ['stop count',data=>data.stops.pop()],
])test('a change in '+label+' requires fresh review before import',async()=>{
 const {view,complete}=await pendingStarter();
 const data=structuredClone(sampleStarter);change(data);
 await complete({ok:true,data});view.autosave();
 assert.equal(view.title,'');assert.equal(view.writes.length,0);
 assert.ok(view.elements().some(e=>e.props.children==='This route changed. Review it again before starting.'));
 view.unmount();
});

for(const code of ['AUTH_REQUIRED','NOT_FOUND','UNAVAILABLE'])test('a failed acceptance read keeps the guide untouched for '+code,async()=>{
 const {view,complete}=await pendingStarter();
 await complete({ok:false,code});view.autosave();
 assert.equal(view.title,'');assert.equal(view.writes.length,0);
 assert.ok(!view.elements().some(e=>e.props.children==='Start private draft'));
 assert.ok(view.elements().some(e=>e.props.code===code && e.props.returnPath==='/en/studio/guides/new?'+starterQuery));
 view.unmount();
});

for(const [label,change] of [
 ['route change',view=>{view.location.pathname='/en/studio/guides';}],
 ['starter change',view=>view.navigate('starter=other&lang=ja')],
 ['session expiry',view=>view.invalidate(null)],
 ['account switch',view=>view.invalidate(crypto.randomUUID())],
 ['page exit',view=>view.pagehide()],
 ['blank choice',view=>view.click('Start blank')],
])test('a late confirmation cannot seed a draft after '+label,async()=>{
 const {view,complete}=await pendingStarter();change(view);
 await complete();view.autosave();
 assert.equal(view.title,'');assert.equal(view.guard.dirty,false);assert.equal(view.writes.length,0);
 view.unmount();
});

test('declining a starter and editing during a slow lookup both keep a manual form',async()=>{
 const blank=editor({actorId:creator,starterQuery,starter});
 await settle();blank.render();blank.click('Start blank');blank.render();blank.autosave();
 assert.equal(blank.title,'');assert.equal(blank.writes.length,0);blank.unmount();

 let finish;
 const view=editor({actorId:creator,starterQuery,starter:()=>new Promise(resolve=>{finish=resolve;})});
 view.edit('Before the lookup');finish({ok:true,data:sampleStarter});await settle();view.render();
 assert.equal(view.title,'Before the lookup');
 assert.ok(!view.elements().some(e=>e.props.children==='Start private draft'));
 view.unmount();
});

test('a starter never competes with same-tab recovery or opens over an existing guide', async()=>{
 const sessionStorage=tabStorage();
 const previous=editor({actorId:creator,sessionStorage});
 previous.edit('Recover me');previous.pagehide();previous.unmount();
 let reads=0;
 const options={actorId:creator,sessionStorage,starterQuery,starter:async()=>{reads++;return {ok:true,data:sampleStarter};}};
 const resumed=editor(options);
 await settle();resumed.render();
 resumed.click('Review local edits');resumed.render();await settle();resumed.render();
 assert.equal(resumed.title,'Recover me');assert.equal(resumed.writes.length,0);
 resumed.unmount();
 const existing=editor({...options,path:'studio/guides/'+crypto.randomUUID()+'/edit'});
 await settle();existing.render();assert.equal(reads,0);existing.unmount();
});

test('an interrupted first save is recovered only for its actor with the same ID and newer edits intact',async()=>{
 const sessionStorage=tabStorage();
 const first=editor({actorId:creator,sessionStorage});
 first.edit('Earlier edit');first.autosave();first.edit('Keep this newer title');
 first.pagehide();first.unmount();
 assert.equal(sessionStorage.rows.size,1);
 const other=editor({actorId:crypto.randomUUID(),sessionStorage});
 assert.equal(other.title,'');other.unmount();
 const resumed=editor({actorId:creator,sessionStorage});
 await settle();resumed.render();
 assert.equal(resumed.writes.length,0);
 resumed.click('Review local edits');resumed.render();
 assert.equal(resumed.title,'Keep this newer title');assert.equal(resumed.writes.length,0);
 const retry=resumed.click('Retry same action');
 assert.deepEqual(JSON.parse(JSON.stringify(resumed.writes[0].args)),JSON.parse(JSON.stringify(first.writes[0].args)));
 assert.equal(resumed.writes[0].args[4],creator);
 resumed.ack();await retry;resumed.render();
 assert.equal(resumed.title,'Keep this newer title');assert.equal(resumed.guard.dirty,true);
 resumed.autosave();assert.equal(resumed.writes[1].args[1],1);
 resumed.ack(1);await settle();resumed.render();
 assert.equal(resumed.guard.dirty,false);assert.equal(sessionStorage.rows.size,0);
 resumed.unmount();
});
test('a lost first acknowledgement is reconciled from the same guide before any retry or remount',async()=>{
 const sessionStorage=tabStorage();
 const first=editor({actorId:creator,sessionStorage});
 first.edit('Already stored');first.autosave();first.pagehide();first.unmount();
 const [id,,,payload]=first.writes[0].args;
 const resumed=editor({actorId:creator,sessionStorage,get:async(value,actorId)=>{
  assert.equal(value,id);assert.equal(actorId,creator);
  return {ok:true,data:{id,status:'draft',revision:1,publishedVersion:0,payload,walkSupport:'legacy'}};
 }});
 await settle();resumed.render();
 assert.equal(resumed.writes.length,0);
 assert.equal(resumed.title,'Already stored');
 assert.equal(resumed.historyWrites[0][2],'/en/studio/guides/'+id+'/edit');
 assert.equal(sessionStorage.rows.size,0);resumed.unmount();
});
test('manual recovery refuses foreign, malformed, expired and Studio-bound forms',()=>{
 const storage=tabStorage(),guideId=crypto.randomUUID();
 const draft={guideId,revision:1,payload:{title:'Local',summary:'',city:'HK',content:{days:[]}}};
 operations.rememberGuide(storage,creator,guideId,draft);
 assert.deepEqual(operations.readGuideRecovery(storage,creator,guideId),draft);
 const [key,raw]=[...storage.rows][0];
 for(const altered of [
  {...JSON.parse(raw),actor:crypto.randomUUID()},
  {...JSON.parse(raw),savedAt:Date.now()-86_400_001},
  {...JSON.parse(raw),draft:{...draft,guideId:crypto.randomUUID()}},
  {...JSON.parse(raw),draft:{...draft,payload:{...draft.payload,content:{days:[null]}}}},
  {...JSON.parse(raw),draft:{...draft,payload:{...draft.payload,content:{days:[{offset:0,title:'',stops:[{title:'',description:'',studioBlockId:'locked',placeId:null,durationMinutes:null,startMinuteOfDay:null}]}]}}}},
 ]){
  storage.setItem(key,JSON.stringify(altered));assert.equal(operations.readGuideRecovery(storage,creator,guideId),null);
 }
});

test('creator navigation waits for the current server acknowledgement and then becomes clean',async()=>{
 const view=editor();assert.ok(view.guard,'creator editor must register its navigation boundary');
 assert.equal(view.guard.dirty,false);assert.equal(view.unload(),false);
 view.edit('Authored route');assert.equal(view.guard.dirty,true);assert.equal(view.guard.kind,'creator');assert.equal(view.unload(),true);
 const saving=view.guard.saveLatest();view.render();assert.equal(view.guard.busy,true);
 view.ack();assert.equal(await saving,true);view.render();assert.equal(view.guard.dirty,false);assert.equal(view.guard.busy,false);assert.equal(view.unload(),false);view.unmount();
});

test('an older acknowledgement cannot authorize leaving with newer creator edits',async()=>{
 const view=editor();view.edit('Earlier title');assert.ok(view.guard);
 const saving=view.guard.saveLatest();view.render();view.edit('Latest title');view.ack();
 assert.equal(await saving,false);view.render();assert.equal(view.title,'Latest title');assert.equal(view.guard.dirty,true);assert.equal(view.unload(),true);view.unmount();
});

test('failed saves keep creator input and an uncertain retry reuses its original command',async()=>{
 const view=editor();view.edit('Keep my work');assert.ok(view.guard);
 const saving=view.guard.saveLatest();view.ack(0,{ok:false,code:'UNAVAILABLE',retryable:true});assert.equal(await saving,false);view.render();
 assert.equal(view.title,'Keep my work');assert.equal(view.guard.dirty,true);assert.equal(view.guard.busy,false);assert.equal(view.unload(),true);
 const retry=view.guard.saveLatest();assert.equal(view.writes[1].args[2],view.writes[0].args[2]);view.ack(1);assert.equal(await retry,true);view.render();assert.equal(view.guard.dirty,false);view.unmount();
});

test('rejected or conflicted creator saves never authorize leaving',async()=>{
 for(const code of ['INVALID','CONFLICT']){
  const view=editor();view.edit('Retained title');assert.ok(view.guard);
  const saving=view.guard.saveLatest();view.ack(0,{ok:false,code,retryable:false});assert.equal(await saving,false);view.render();
  assert.equal(view.title,'Retained title');assert.equal(view.guard.dirty,true);assert.equal(view.unload(),true);view.unmount();
 }
});

test('an unmounted creator editor ignores a late save acknowledgement',async()=>{
 const view=editor();view.edit('Late save');assert.ok(view.guard);const saving=view.guard.saveLatest();
 view.unmount();view.ack();assert.equal(await saving,false);assert.equal(view.unload(),false);
});

for(const action of ['publish','withdraw'])test(`save-and-leave cannot replay an uncertain ${action} command`,async()=>{
 const view=editor();view.edit('Published route');assert.ok(view.guard);
 const saving=view.guard.saveLatest(),write=view.writes[0];
 const payload=structuredClone(write.args[3]);payload.city='Kyoto';payload.summary='Authored summary';payload.content.days[0].stops[0].title='Authored stop';
 view.ack(0,{ok:true,data:{id:write.args[0],revision:1,publishedVersion:1,sourceChanged:false,status:'published',payload}});assert.equal(await saving,true);view.render();
 const command=action==='publish'?view.confirmPublish():view.click('Withdraw adoption');
 view.ack(1,{ok:false,code:'UNAVAILABLE',retryable:true});await command;view.render();assert.equal(view.guard.dirty,true);
 const count=view.writes.length;
 const leaving=view.guard.saveLatest();
 // A broken implementation starts another network request here and never settles.
 assert.equal(view.writes.length,count,'leaving must not publish or withdraw content');
 assert.equal(await leaving,false);assert.equal(view.guard.dirty,true);
 const urlWrites=view.historyWrites.length;view.continueEditing();
 assert.equal(view.historyWrites.length,urlWrites,'an unresolved public action cannot remount the editor');view.unmount();
});


test('first creator save preserves the router state during canonicalization',async()=>{
 const view=editor();view.edit('Saved guide');const saving=view.guard.saveLatest();view.ack();await saving;
 assert.equal(view.historyWrites.length,1);
 assert.deepEqual(view.historyWrites[0][0],{__NA:true,router:{tree:'retained'}});view.unmount();
});

for(const startsBeforeLeave of [false,true])test(`autosave keeps the new-guide URL while leave is pending (startsBeforeLeave=${startsBeforeLeave})`,async()=>{
 const view=editor();view.edit('Autosaved guide');
 if(startsBeforeLeave)view.autosave();
 view.setLeaving(true);if(!startsBeforeLeave)view.autosave();
 assert.equal(view.writes.length,1);view.ack();await new Promise(resolve=>setImmediate(resolve));view.render();
 assert.equal(view.guard.dirty,false);assert.equal(view.title,'Autosaved guide');
 assert.equal(view.historyWrites.length,0,'autosave cannot change routes while the dialog is open');view.unmount();
});


test('continuing after an acknowledged autosave restores the saved new-guide URL',async()=>{
 const view=editor();view.edit('Saved while deciding');view.setLeaving(true);view.autosave();
 view.ack();await new Promise(resolve=>setImmediate(resolve));view.render();
 assert.equal(view.guard.dirty,false);assert.equal(view.historyWrites.length,0);
 view.continueEditing();
 assert.equal(view.historyWrites.length,1,'continuing must restore the acknowledged draft URL');
 assert.equal(view.historyWrites[0][2],'/en/studio/guides/'+view.writes[0].args[0]+'/edit');
 assert.deepEqual(view.historyWrites[0][0],{__NA:true,router:{tree:'retained'}});view.unmount();
});

test('continuing after an older autosave keeps newer edits until their own acknowledgement',async()=>{
 const view=editor();view.edit('Earlier saved title');view.setLeaving(true);view.autosave();
 view.edit('Newer unsaved title');view.ack();await new Promise(resolve=>setImmediate(resolve));view.render();
 view.continueEditing();
 assert.equal(view.historyWrites.length,0,'an older save cannot remount an editor with newer input');
 assert.equal(view.guard.dirty,true);assert.equal(view.title,'Newer unsaved title');assert.equal(view.unload(),true);
 view.autosave();assert.equal(view.writes.length,2);view.ack(1);await new Promise(resolve=>setImmediate(resolve));view.render();
 assert.equal(view.guard.dirty,false);assert.equal(view.historyWrites.length,1);
 assert.equal(view.historyWrites[0][2],'/en/studio/guides/'+view.writes[1].args[0]+'/edit');view.unmount();
});

for(const retryable of [false,true])test(`continuing after a failed autosave keeps its new-guide input (retryable=${retryable})`,async()=>{
 const view=editor();view.edit('Unsaved after failure');view.setLeaving(true);view.autosave();
 view.ack(0,{ok:false,code:retryable?'UNAVAILABLE':'INVALID',retryable});await new Promise(resolve=>setImmediate(resolve));view.render();
 view.continueEditing();assert.equal(view.historyWrites.length,0);assert.equal(view.guard.dirty,true);
 assert.equal(view.title,'Unsaved after failure');assert.equal(view.unload(),true);view.unmount();
});


for(const source of ['manual','autosave','save-and-leave'])for(const cancelBeforeAck of [false,true])test(`${source} uses the live leave guard at acknowledgement (cancelBeforeAck=${cancelBeforeAck})`,async()=>{
 const view=editor();view.edit('Saved through '+source);
 let saving;
 if(source==='manual')saving=view.click('Save draft');
 else if(source==='autosave')view.autosave();
 else {view.setLeaving(true);saving=view.guard.saveLatest();}
 view.setLeaving(true);view.render();assert.equal(view.writes.length,1);
 if(cancelBeforeAck){view.continueEditing();assert.equal(view.historyWrites.length,0);}
 view.ack();if(saving)await saving;else await new Promise(resolve=>setImmediate(resolve));view.render();
 assert.equal(view.guard.dirty,false);assert.equal(view.title,'Saved through '+source);
 assert.equal(view.historyWrites.length,cancelBeforeAck?1:0,'a save cannot canonicalize while any leave is pending');
 if(!cancelBeforeAck)view.continueEditing();
 assert.equal(view.historyWrites.length,1);assert.deepEqual(view.historyWrites[0][0],{__NA:true,router:{tree:'retained'}});
 assert.equal(view.historyWrites[0][2],'/en/studio/guides/'+view.writes[0].args[0]+'/edit');view.unmount();
});
