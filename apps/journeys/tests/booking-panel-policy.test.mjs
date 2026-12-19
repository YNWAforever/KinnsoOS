import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as validation from '../lib/api/validation.ts';
import * as bookingLabelsModule from '../lib/seo/booking-labels.ts';
import * as publicLanguageModule from '../lib/seo/public-language.ts';
import {BOOKING_DATE_HINT_KEY,readBookingDateHint,writeBookingDateHint} from '../lib/trips/booking-date-hint.ts';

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

function panelEnvironment({fetch,invalidations,recoveryCalls,bookingDateHint={},recovery={},recoveryStorage,date=Date}){
 const rt=runtime(),module={exports:{}};
 const realRecovery=recoveryStorage&&recoveryEnvironment([],recoveryStorage,rt).hook;
 const context=createContext({
  module,exports:module.exports,Error,URL,URLSearchParams,AbortController,crypto,fetch,Date:date,
  require:name=>{
   if(name==='react')return rt.react;
   if(name==='react/jsx-runtime')return{jsx:rt.jsx,jsxs:rt.jsx};
   if(name==='../../lib/journey-flow/client')return{currentGuideJourney:()=>'',guideJourneyHeaders:()=>undefined};
   if(name==='../../lib/api/validation')return validation;
   if(name==='../../lib/seo/booking-labels.ts')return bookingLabelsModule;
   if(name==='../../lib/seo/public-language.ts')return publicLanguageModule;
   if(name==='../../lib/trips/booking-date-hint')return{readBookingDateHint:()=>null,clearBookingDateHint:()=>{},...bookingDateHint};
   if(name==='../../lib/trips/local-drafts')return{invalidateAccountViews:(...args)=>invalidations.push(args),subscribeAccountInvalidation:()=>()=>{}};
   if(name==='./useWorkspaceRecovery')return{useWorkspaceRecovery:realRecovery??(args=>{recoveryCalls.push(args);return{ready:true,saved:false,error:'',retain:async()=>{},clear:async()=>{},release:async()=>{},complete:async()=>{},...recovery};})};
   if(name==='./ui')return{useApp:()=>({t:(en)=>en,href:path=>'/en/'+path,locale:'en',journeyFlowEnabled:false})};
   throw Error('unexpected dependency '+name);
  },
 });
 runInContext(compiled.code,context);
 return{module,mount:rt.mount};
}

function recoveryEnvironment(sync,storage={},rt=runtime()){
 const module={exports:{}};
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
    ...storage,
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

const guideId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const actorId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestId='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const multiDay={startsOn:'2030-05-01',endsOn:'2030-05-03'};
const recoveredDraft={startsOn:'2030-06-01',endsOn:'2030-06-04',partySize:5,note:'Window seat please'};
const englishHintCopy={
 useSavedTripDates:'Use dates from my saved trip',
 savedTripDatesNote:'These dates came only from your saved device trip in this tab. Nothing is sent until you choose Send request.',
 savedTripDatesApplied:'Saved trip dates added. Review them before sending your request.',
};

function hintFixture(range=multiDay){
 const fixture={record:{guideId,range},reads:[],clears:[]};
 fixture.module={
  readBookingDateHint(id){fixture.reads.push(id);return fixture.record?.guideId===id?fixture.record.range:null;},
  clearBookingDateHint(id){fixture.clears.push(id);if(fixture.record?.guideId===id)fixture.record=null;},
 };
 return fixture;
}

function recoveryStorageFixture(){
 const records=new Map(),saves=[];
 const key=(actor,scope)=>JSON.stringify([actor,scope]);
 const storage={
  async readLocalWorkspaceRecovery(actor,scope){return JSON.parse(records.get(key(actor,scope))??'null');},
  async saveLocalWorkspaceRecovery(actor,scope,value){
   const serialized=JSON.stringify(value);
   records.set(key(actor,scope),serialized);
   saves.push([actor,scope,JSON.parse(serialized)]);
  },
  async clearLocalWorkspaceRecovery(actor,scope){records.delete(key(actor,scope));},
 };
 return{storage,saves};
}

function hintAction(tree,copy=englishHintCopy.useSavedTripDates){
 return nodes(tree).find(node=>node.type==='button'&&node.props.children===copy);
}

function field(tree,name){
 const node=nodes(tree).find(node=>node.props?.['data-testid']==='booking-request-'+name);
 assert.ok(node,name);
 return node.props;
}

function formValues(tree){
 return{startsOn:field(tree,'start').value,endsOn:field(tree,'end').value,partySize:field(tree,'party').value,note:field(tree,'note').value};
}

async function mountHintForm({hint=hintFixture(),recovery={},measurementEnabled=false,language='en',fetch,unavailable=[]}={}){
 const recoveryCalls=[],fetchCalls=[],retained=[];
 const {module,mount}=panelEnvironment({invalidations:[],recoveryCalls,bookingDateHint:hint.module,
  recovery:{retain:async action=>{retained.push(action);},...recovery},
  fetch:async(...args)=>{fetchCalls.push(args);if(fetch)return fetch(...args);throw Error('unexpected booking fetch');},
 });
 const mounted=await mount(module.exports.BookingForm,{actorId,guideId,unavailable,onExpired(){},onSent(){},
  labels:bookingLabelsModule.bookingLabels[language],measurementEnabled});
 return{mounted,hint,recoveryCalls,fetchCalls,retained};
}

test('saved trip date copy is present in every public booking language',()=>{
 for(const language of ['en','zh-HK','zh-tw','zh-cn','ja','ko','th']){
  for(const key of Object.keys(englishHintCopy)){
   const copy=bookingLabelsModule.bookingLabels[language][key];
   assert.equal(typeof copy,'string',`${language}.${key}`);
   assert.ok(copy.trim(),`${language}.${key}`);
   if(language==='en')assert.equal(copy,englishHintCopy[key]);
  }
 }
});

test('signed-out visitors cannot read or apply a saved trip date hint',async()=>{
 const hint=hintFixture();
 const {module,mount}=panelEnvironment({invalidations:[],recoveryCalls:[],bookingDateHint:hint.module,
  fetch:async url=>String(url)==='/api/booking-requests'?{status:401,ok:false}:{status:200,ok:true,json:async()=>({data:{ranges:[]}})},
 });
 const mounted=await mount(module.exports.BookingRequestPanel,{guideId,locale:'en'});
 assert.ok(nodes(mounted.tree()).some(node=>node.type==='a'&&node.props.children===bookingLabelsModule.bookingLabels.en.signIn));
 assert.equal(nodes(mounted.tree()).some(node=>node.type?.name==='BookingForm'),false);
 assert.equal(hintAction(mounted.tree()),undefined);
 assert.deepEqual(hint.reads,[]);
 mounted.unmount();
});

test('booking recovery must be ready before reading or offering the hint',async()=>{
 const {mounted,hint}=await mountHintForm({recovery:{ready:false}});
 assert.equal(hintAction(mounted.tree()),undefined);
 assert.deepEqual(hint.reads,[]);
 mounted.unmount();
});

test('another guide has no saved trip date action',async()=>{
 const hint=hintFixture();
 hint.record.guideId=requestId;
 const {mounted}=await mountHintForm({hint});
 assert.equal(hintAction(mounted.tree()),undefined);
 assert.deepEqual(hint.reads,[guideId]);
 mounted.unmount();
});

for(const measurementEnabled of [false,true]){
 test('ready form offers and applies the localized hint on click; measurement '+measurementEnabled,async()=>{
  const language='zh-HK';
  const {mounted,hint,recoveryCalls,fetchCalls}=await mountHintForm({language,measurementEnabled});
  const action=hintAction(mounted.tree(),'使用已儲存行程的日期');
  assert.ok(action);
  assert.equal(action.props.type,'button');
  assert.ok(nodes(mounted.tree()).some(node=>node.props?.children==='這些日期僅來自此分頁中你已儲存的裝置行程。在你選擇「送出申請」前，不會傳送任何資料。'));
  assert.notEqual(field(mounted.tree(),'start').value,multiDay.startsOn);
  assert.equal(field(mounted.tree(),'end').value,'');
  assert.deepEqual(hint.reads,[guideId]);
  assert.equal(recoveryCalls.at(-1).journeyFlowEnabled,measurementEnabled);
  assert.equal(recoveryCalls.at(-1).dirty,false);
  assert.deepEqual(fetchCalls,[]);
  action.props.onClick();
  const tree=mounted.render();
  assert.deepEqual(formValues(tree),{...multiDay,partySize:2,note:''});
  for(const [name,copy] of [['start','希望開始日期'],['end','結束日期（可選）']]){
   assert.ok(nodes(tree).some(node=>node.type==='label'&&node.props.children[0]===copy&&node.props.children[1].props===field(tree,name)));
  }
  assert.equal(nodes(tree).find(node=>node.props?.role==='status')?.props.children,'已加入已儲存行程的日期。送出申請前請先核對。');
  assert.equal(hintAction(tree,'使用已儲存行程的日期'),undefined);
  assert.deepEqual(hint.clears,[guideId]);
  assert.deepEqual(fetchCalls,[]);
  mounted.unmount();
 });
}

test('selecting the action re-reads the hint, edits dates only, and marks the draft dirty without submitting',async()=>{
 const {mounted,hint,recoveryCalls,fetchCalls,retained}=await mountHintForm();
 field(mounted.tree(),'party').onChange({target:{value:'5'}});
 field(mounted.tree(),'note').onChange({target:{value:'Window seat please'}});
 mounted.render();
 hint.record.range={startsOn:'2030-07-01',endsOn:'2030-07-04'};
 const action=hintAction(mounted.tree());
 assert.ok(action);
 action.props.onClick();
 const tree=mounted.render();
 assert.deepEqual(formValues(tree),{startsOn:'2030-07-01',endsOn:'2030-07-04',partySize:5,note:'Window seat please'});
 assert.equal(recoveryCalls.at(-1).dirty,true);
 assert.deepEqual({...recoveryCalls.at(-1).draft},formValues(tree));
 assert.deepEqual(hint.reads,[guideId,guideId]);
 assert.deepEqual(hint.clears,[guideId]);
 assert.equal(hintAction(tree),undefined);
 assert.equal(nodes(tree).find(node=>node.props?.role==='status')?.props.children,englishHintCopy.savedTripDatesApplied);
 assert.deepEqual(fetchCalls,[]);
 assert.deepEqual(retained,[]);
 mounted.unmount();
});

test('applying the hint to a pristine form marks its recovery draft dirty',async()=>{
 const {mounted,recoveryCalls}=await mountHintForm();
 assert.equal(recoveryCalls.at(-1).dirty,false);
 const action=hintAction(mounted.tree());
 assert.ok(action);
 action.props.onClick();
 const tree=mounted.render();
 assert.deepEqual(formValues(tree),{...multiDay,partySize:2,note:''});
 assert.equal(recoveryCalls.at(-1).dirty,true);
 assert.deepEqual({...recoveryCalls.at(-1).draft},formValues(tree));
 mounted.unmount();
});

test('real recovery hook persists an unchanged draft when dirty becomes true and restores it on reopening',async()=>{
 const {storage,saves}=recoveryStorageFixture();
 const scope=`booking-request:${guideId}`;
 const draft={startsOn:'2030-05-08',endsOn:'',partySize:2,note:''};
 const {hook,mount}=recoveryEnvironment([],storage);
 const props={actorId,scope,authorized:true,draft,pending:null,dirty:false,restore(){}};
 const mounted=await mount(hook,props);
 assert.equal(mounted.tree().ready,true);
 assert.deepEqual(saves,[]);
 assert.equal(await storage.readLocalWorkspaceRecovery(actorId,scope),null);

 props.dirty=true;
 mounted.render();
 await tick();
 assert.equal(mounted.render().saved,true);
 const expected={version:1,draft,pending:null};
 assert.deepEqual(saves,[[actorId,scope,expected]]);
 mounted.unmount();

 const restored=[];
 const reopenedEnvironment=recoveryEnvironment([],storage);
 const reopenedProps={...props,dirty:false,restore(value){restored.push(value);reopenedProps.draft=value.draft;reopenedProps.dirty=true;}};
 const reopened=await reopenedEnvironment.mount(reopenedEnvironment.hook,reopenedProps);
 assert.equal(reopened.tree().ready,true);
 assert.deepEqual(restored,[expected]);
 assert.deepEqual(await storage.readLocalWorkspaceRecovery(actorId,scope),expected);
 reopened.unmount();
});

test('booking form persists an applied hint identical to default dates and restores the selection on a later day',async()=>{
 const {storage,saves}=recoveryStorageFixture();
 const hint=hintFixture({startsOn:'2030-05-08',endsOn:null});
 let now=Date.parse('2030-05-01T12:00:00Z');
 class BookingDate extends Date{static now(){return now;}}
 const props={actorId,guideId,unavailable:[],onExpired(){},onSent(){},labels:bookingLabelsModule.bookingLabels.en,measurementEnabled:false};
 const environment=()=>panelEnvironment({invalidations:[],recoveryCalls:[],bookingDateHint:hint.module,
  recoveryStorage:storage,date:BookingDate,fetch:async()=>{throw Error('no booking fetch expected');},
 });
 const initial=environment();
 const mounted=await initial.mount(initial.module.exports.BookingForm,props);
 const before={startsOn:'2030-05-08',endsOn:'',partySize:2,note:''};
 assert.deepEqual(formValues(mounted.tree()),before);
 assert.deepEqual(saves,[]);
 const action=hintAction(mounted.tree());
 assert.ok(action);
 action.props.onClick();
 assert.deepEqual(formValues(mounted.render()),before);
 await tick();
 assert.deepEqual(hint.clears,[guideId]);
 assert.equal(hint.record,null);
 assert.deepEqual(saves,[[actorId,`booking-request:${guideId}`,{version:1,draft:before,pending:null}]]);
 mounted.unmount();

 now=Date.parse('2030-05-02T12:00:00Z');
 const next=environment();
 const reopened=await next.mount(next.module.exports.BookingForm,props);
 assert.deepEqual(formValues(reopened.tree()),before);
 assert.equal(hintAction(reopened.tree()),undefined);
 reopened.unmount();
});

test('an expired or replaced hint disappears on selection without editing the draft',async()=>{
 const {mounted,hint,recoveryCalls,fetchCalls,retained}=await mountHintForm();
 const before=formValues(mounted.tree());
 const action=hintAction(mounted.tree());
 assert.ok(action);
 hint.record=null;
 action.props.onClick();
 const tree=mounted.render();
 assert.deepEqual(formValues(tree),before);
 assert.equal(recoveryCalls.at(-1).dirty,false);
 assert.equal(hintAction(tree),undefined);
 assert.equal(nodes(tree).some(node=>node.props?.role==='status'),false);
 assert.deepEqual(hint.reads,[guideId,guideId]);
 assert.deepEqual(hint.clears,[]);
 assert.deepEqual(fetchCalls,[]);
 assert.deepEqual(retained,[]);
 mounted.unmount();
});

test('a hint that becomes past at UTC midnight cannot be applied from an already-open form',async()=>{
 let now=Date.UTC(2030,4,1,23,55);
 const records=new Map();
 const storage={getItem:key=>records.get(key)??null,setItem:(key,value)=>records.set(key,value),removeItem:key=>records.delete(key)};
 writeBookingDateHint(guideId,{startsOn:'2030-05-01',endsOn:'2030-05-03'},now,storage);
 const hint={module:{readBookingDateHint:id=>readBookingDateHint(id,now,storage)}};
 const {mounted,recoveryCalls,fetchCalls}=await mountHintForm({hint});
 const before=formValues(mounted.tree());
 const action=hintAction(mounted.tree());
 assert.ok(action);
 now=Date.UTC(2030,4,2,0,5);
 action.props.onClick();
 const tree=mounted.render();
 assert.deepEqual(formValues(tree),before);
 assert.equal(hintAction(tree),undefined);
 assert.equal(recoveryCalls.at(-1).dirty,false);
 assert.equal(storage.getItem(BOOKING_DATE_HINT_KEY),null);
 assert.deepEqual(fetchCalls,[]);
 mounted.unmount();
});

test('applying saved dates clears a previous overlapping date warning',async()=>{
 const {mounted,fetchCalls}=await mountHintForm({unavailable:[{startsOn:'2030-06-01',endsOn:'2030-06-04'}]});
 field(mounted.tree(),'start').onChange({target:{value:'2030-06-02'}});
 const before=mounted.render();
 nodes(before).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
 const overlap=mounted.render();
 assert.equal(nodes(overlap).find(node=>node.props?.role==='alert')?.props.children,bookingLabelsModule.bookingLabels.en.overlap);
 const action=hintAction(overlap);
 assert.ok(action);
 action.props.onClick();
 const tree=mounted.render();
 assert.deepEqual(formValues(tree),{...multiDay,partySize:2,note:''});
 assert.equal(nodes(tree).find(node=>node.props?.role==='status')?.props.children,englishHintCopy.savedTripDatesApplied);
 assert.equal(nodes(tree).find(node=>node.props?.role==='alert'),undefined);
 assert.deepEqual(fetchCalls,[]);
 mounted.unmount();
});

for(const [status,reason,errorKey,cleared] of [
 [400,'invalid-request','invalidRequest',true],
 [400,'dates-unavailable','overlap',true],
 [409,'duplicate','duplicate',false],
 [429,'rate-limited','rateLimited',false],
 [404,'guide-unavailable','guideUnavailable',false],
]){
 test(`applying saved dates ${cleared?'clears':'preserves'} the ${errorKey} response warning`,async()=>{
  const {mounted,fetchCalls}=await mountHintForm({fetch:async()=>({status,json:async()=>({ok:false,reason})})});
  nodes(mounted.tree()).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
  await tick();
  mounted.render();
  const failed=mounted.render();
  assert.equal(nodes(failed).find(node=>node.props?.role==='alert')?.props.children,bookingLabelsModule.bookingLabels.en[errorKey]);
  const action=hintAction(failed);
  assert.ok(action);
  action.props.onClick();
  const tree=mounted.render();
  assert.equal(nodes(tree).find(node=>node.props?.role==='status')?.props.children,englishHintCopy.savedTripDatesApplied);
  assert.equal(nodes(tree).find(node=>node.props?.role==='alert')?.props.children,cleared?undefined:bookingLabelsModule.bookingLabels.en[errorKey]);
  assert.equal(fetchCalls.length,1);
  mounted.unmount();
 });
}

for(const [range,expectedEnd] of [[multiDay,'2030-05-03'],[{startsOn:'2030-05-01',endsOn:null},'']]){
 test('recovered draft keeps its values until explicit selection; end date '+(expectedEnd||'empty'),async()=>{
  const recovery={ready:false};
  // The recovery fixture exposes readiness through a getter as the draft is restored.
  const hint=hintFixture(range),recoveryCalls=[];
  const {module,mount}=panelEnvironment({invalidations:[],recoveryCalls,bookingDateHint:hint.module,
   recovery:{get ready(){return recovery.ready;}},fetch:async()=>{throw Error('no fetch expected');},
  });
  const mounted=await mount(module.exports.BookingForm,{actorId,guideId,unavailable:[],onExpired(){},onSent(){},labels:bookingLabelsModule.bookingLabels.en,measurementEnabled:false});
  recoveryCalls.at(-1).restore({version:1,draft:recoveredDraft,pending:null});
  recovery.ready=true;
  mounted.render();
  const tree=mounted.render();
  assert.deepEqual(formValues(tree),recoveredDraft);
  const action=hintAction(tree);
  assert.ok(action);
  action.props.onClick();
  assert.deepEqual(formValues(mounted.render()),{...recoveredDraft,startsOn:'2030-05-01',endsOn:expectedEnd});
  assert.equal(recoveryCalls.at(-1).dirty,true);
  assert.deepEqual(hint.clears,[guideId]);
  mounted.unmount();
 });
}

test('restored pending commands hide the action and leave the command intact',async()=>{
 const hint=hintFixture(),recovery={ready:false},recoveryCalls=[];
 const {module,mount}=panelEnvironment({invalidations:[],recoveryCalls,bookingDateHint:hint.module,
  recovery:{get ready(){return recovery.ready;}},fetch:async()=>{throw Error('no fetch expected');},
 });
 const mounted=await mount(module.exports.BookingForm,{actorId,guideId,unavailable:[],onExpired(){},onSent(){},labels:bookingLabelsModule.bookingLabels.en,measurementEnabled:false});
 const pending={id:requestId,command:{guideId,startsOn:recoveredDraft.startsOn,endsOn:recoveredDraft.endsOn,partySize:5,message:recoveredDraft.note}};
 recoveryCalls.at(-1).restore({version:1,draft:recoveredDraft,pending});
 recovery.ready=true;
 mounted.render();
 const tree=mounted.render();
 assert.equal(hintAction(tree),undefined);
 assert.deepEqual(formValues(tree),recoveredDraft);
 assert.equal(recoveryCalls.at(-1).pending.id,requestId);
 assert.deepEqual(hint.reads,[]);
 assert.deepEqual(hint.clears,[]);
 mounted.unmount();
});

test('busy form hides the action and blocks a click captured before submission',async()=>{
 let finishRetain;
 const {mounted,hint,recoveryCalls,fetchCalls}=await mountHintForm({recovery:{retain:()=>new Promise(resolve=>{finishRetain=resolve;})}});
 const before=formValues(mounted.tree());
 const action=hintAction(mounted.tree());
 assert.ok(action);
 nodes(mounted.tree()).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
 assert.equal(hintAction(mounted.render()),undefined);
 action.props.onClick();
 assert.deepEqual(formValues(mounted.render()),before);
 assert.equal(recoveryCalls.at(-1).dirty,false);
 assert.deepEqual(hint.reads,[guideId]);
 assert.deepEqual(hint.clears,[]);
 assert.deepEqual(fetchCalls,[]);
 // Unmount before releasing the in-flight recovery operation.
 mounted.unmount();
 finishRetain();
 await tick();
});

test('successful booking clears an unapplied hint before displaying the reset form',async()=>{
 const {mounted,hint,recoveryCalls,fetchCalls}=await mountHintForm({fetch:async()=>({status:201,ok:true,json:async()=>({ok:true,data:{id:requestId}})})});
 field(mounted.tree(),'note').onChange({target:{value:'My request'}});
 field(mounted.tree(),'start').onChange({target:{value:'2030-08-01'}});
 mounted.render();
 assert.ok(hintAction(mounted.tree()));
 nodes(mounted.tree()).find(node=>node.type==='form').props.onSubmit({preventDefault(){}});
 await tick();
 const tree=mounted.render();
 assert.deepEqual(hint.clears,[guideId]);
 assert.equal(hint.record,null);
 assert.equal(hintAction(tree),undefined);
 assert.equal(field(tree,'note').value,'');
 assert.equal(recoveryCalls.at(-1).dirty,false);
 assert.equal(nodes(tree).find(node=>node.props?.role==='status')?.props.children,bookingLabelsModule.bookingLabels.en.saved);
 assert.equal(fetchCalls.length,1);
 const [url,options]=fetchCalls[0];
 assert.equal(url,'/api/booking-requests');
 const body=JSON.parse(options.body);
 assert.deepEqual(body,{guideId,startsOn:'2030-08-01',endsOn:null,partySize:2,message:'My request',requestId:body.requestId});
 assert.ok(validation.uuid(body.requestId));
 mounted.unmount();
});
