import * as fieldDirections from '../lib/walks/field-directions.ts';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as ops from '../lib/creators/editor-operations.ts';
const stop=()=>({title:'Authored stop',description:'',placeId:null,startMinuteOfDay:null,durationMinutes:null});
const ready=()=>({title:'Original route',city:'Kyoto',summary:'A route authored with permission',content:{days:[{offset:0,title:'',stops:[stop()]}]}});

test('publication guidance identifies missing metadata without inventing route content',()=>{
 assert.equal(typeof ops.publicationReadiness,'function');
 const draft=ready();draft.title=' ';draft.city='';draft.summary='';const before=structuredClone(draft);
 assert.deepEqual(ops.publicationReadiness(draft),{dayCount:1,stopCount:1,issues:[{code:'title'},{code:'city'},{code:'summary'}]});assert.deepEqual(draft,before);
});
test('publication guidance points to empty days and unnamed stops while optional detail stays optional',()=>{
 assert.equal(typeof ops.publicationReadiness,'function');const draft=ready();
 assert.deepEqual(ops.publicationReadiness(draft),{dayCount:1,stopCount:1,issues:[]});
 draft.content.days.push({offset:2,title:'',stops:[]});draft.content.days[0].stops[0].title=' ';
 assert.deepEqual(ops.publicationReadiness(draft),{dayCount:2,stopCount:1,issues:[{code:'stopTitle',day:0,stop:0},{code:'stops',day:1}]});
 draft.content.days=[];assert.deepEqual(ops.publicationReadiness(draft),{dayCount:0,stopCount:0,issues:[{code:'days'}]});
});

// Exercise the actual editor at its framework/network boundaries, as the existing editor suite does.
import {readFile} from 'node:fs/promises';import {createContext,runInContext} from 'node:vm';import {transform} from 'esbuild';
async function editor(payload,locale='en',profilePublished=true,guide={status:'draft',publishedVersion:0,revision:1}){
 const source=await readFile(new URL('../app/travel/CreatorWorkspace.tsx',import.meta.url),'utf8');
 const compiled=await transform(source+'\nexport {CreatorEditor};',{loader:'tsx',format:'cjs',jsx:'automatic'});
 const states=[],refs=[],effects=[],writes=[],unpublishes=[],discards=[];let cursor=0,tree;
 const hooks={useId:()=>':readiness:',useState(v){const i=cursor++;if(!(i in states))states[i]=typeof v==='function'?v():v;return[states[i],v=>states[i]=typeof v==='function'?v(states[i]):v];},useRef(v){const i=cursor++;return refs[i]??(refs[i]={current:v});},useEffect(work,deps){const i=cursor++,old=effects[i];if(!old||deps.some((v,j)=>!Object.is(v,old.deps[j])))effects[i]={work,deps,pending:true};}};
 const jsx=(type,props)=>({type,props}),module={exports:{}};
 runInContext(compiled.code,createContext({module,exports:module.exports,crypto,window:{addEventListener(){},removeEventListener(){}},setTimeout:()=>0,clearTimeout(){},require:name=>{
  if(name==='./UnsavedDraftGuard')return{useUnsavedDraftGuard(){return()=>false;}};if(name==='react')return hooks;if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};if(name==='next/link')return{__esModule:true,default:'a'};if(name==='next/navigation')return{useRouter:()=>({refresh(){}})};
  if(name==='./ui')return{useApp:()=>({t:(en,zh)=>locale==='zh-HK'?zh:en,href:p=>'/'+locale+'/'+p})};
  if(name==='../../lib/creators/contracts')return{emptyDraft:()=>ready(),creators:{get:async()=>({ok:true,data:{id:'guide',payload,canDiscard:guide.canDiscard,walkSupport:guide.walkSupport,revision:guide.revision,publishedVersion:guide.publishedVersion,sourceChanged:false,hasNewerDraftEdits:false,updatedAt:'2026-11-17T02:00:00.000Z',status:guide.status}}),publish:async(...args)=>{writes.push(args);return{ok:false,code:'UNAVAILABLE',retryable:true};},unpublish:async(...args)=>{unpublishes.push(args);return{ok:true,data:{draft:{id:'guide',payload,canDiscard:guide.canDiscard,walkSupport:guide.walkSupport,revision:guide.revision,publishedVersion:guide.publishedVersion,sourceChanged:false,hasNewerDraftEdits:false,updatedAt:'2026-11-17T02:00:00.000Z',status:'draft'},publishedVersion:guide.publishedVersion,changed:true}};},discard:async(...args)=>{discards.push(args);return{ok:true,data:{discarded:true,id:'guide'}};}}};
  if(name==='../../lib/creators/editor-operations')return ops;
  if(name==='../../lib/creators/profile-draft')return{clearProfileDraft(){},cleanProfile:profile=>profile,profileByteLength:()=>0,profileWithinLimits:()=>true,readProfileDraft:()=>null,writeProfileDraft:()=>({savedAt:''}),draftSavedLabel:()=>''};
  if(name==='../../lib/creators/identity')return{checkIdentity:()=>({ok:true,displayName:'',handle:''}),identityMessage:()=>'',normalizeHandle:value=>value};
  if(name==='./StarterCoverage')return{StarterCoverage(){throw Error('Coverage requires server inventory');}};
  if(name==='./WorkspaceServiceState')return{WorkspaceServiceState(){throw Error('Editor must not render the entry service state');}};
  if(name==='../../lib/creators/handles')return{PLATFORMS:[]};
  if(name==='../../lib/walks/field-directions')return fieldDirections;
    if(name==='./WorldStopPicker')return{};
    if(name==='./WalkScouting')return{WalkScouting:()=>null};
    if(name==='./CreatorWalkRoutes')return{CreatorWalkRoutes:()=>null};
  if(name==='../../lib/trips/local-drafts'||name==='./CreatorCollaborationTasks')return{};
  if(name==='./CreatorContentStatus')return{CreatorContentStatus:()=>null};
  if(name==='./CreatorPerformance')return{CreatorPerformance:()=>null};
  if(name==='./AvailabilityPanel')return{AvailabilityPanel:()=>null};
  if(name==='./CreatorBookingInbox')return{CreatorBookingInbox:()=>null};
  if(name==='./DraftAttestation')return{DraftAttestation:()=>null};
  if(name==='./CreatorAvatar')return{CreatorAvatar:()=>null};
  if(name==='./GuidePricePanel')return{GuidePricePanel:()=>null};
  throw Error(name);
 }}));
 function render(){cursor=0;tree=module.exports.CreatorEditor({path:'studio/guides/guide/edit',profilePublished});for(const e of effects)if(e?.pending){e.pending=false;e.work();}}
 function elements(node){if(arguments.length===0)node=tree;return!node||typeof node!=='object'?[]:[node,...[node.props?.children].flat(Infinity).flatMap(n=>elements(n))];}
 const text=n=>typeof n==='string'||typeof n==='number'?String(n):n&&typeof n==='object'?[n.props?.children].flat(Infinity).map(text).join(' '):'';
 render();await new Promise(r=>setImmediate(r));render();return{render,elements,text:()=>text(tree),writes,unpublishes,discards};
}
for(const locale of ['en','zh-HK'])test(`actual editor gives field destinations and blocks incomplete publication (${locale})`,async()=>{
 const draft=ready();draft.title='';draft.content.days[0].stops[0].title='';const h=await editor(draft,locale);
 const publish=h.elements().find(n=>n.type==='button'&&n.props.children===(locale==='en'?'Publish structured version':'發布結構化版本'));
 assert.equal(publish.props.disabled,true);
 const links=h.elements().filter(n=>n.type==='a'&&n.props.href?.startsWith('#'));
 assert.equal(links.length,2);for(const a of links)assert.ok(h.elements().some(n=>n.props.id===a.props.href.slice(1)),'missing field link resolves to an actual editor control');
 assert.ok(h.text().includes(locale==='en'?'Before publishing':'發布前檢查'));
});
test('an unpublished creator profile is disclosed before guide publication',async()=>{
 const h=await editor(ready(),'en',false);
 assert.match(h.text(),/will not appear publicly until you publish your creator profile/);
 assert.ok(h.elements().some(n=>n.type==='a'&&n.props.href==='/en/studio'));
});
test('publication opens a review first and a changed snapshot cannot be confirmed',async()=>{
 const h=await editor(ready());const button=label=>h.elements().find(n=>n.type==='button'&&n.props.children===label);
 assert.equal(button('Publish structured version').props.disabled,false);
 button('Publish structured version').props.onClick();h.render();
 assert.equal(h.writes.length,0,'opening the review must not publish');
 const review=h.elements().find(n=>n.type==='input'&&n.props.type==='checkbox');
 const confirm=button('Confirm publication now');
 assert.ok(review);assert.equal(confirm.props.disabled,true);
 review.props.onChange({target:{checked:true}});h.render();
 assert.equal(button('Confirm publication now').props.disabled,false);
 const title=h.elements().find(n=>n.type==='input'&&String(n.props.id).endsWith('-title'));
 title.props.onChange({target:{value:'Changed after review'}});h.render();
 assert.equal(button('Confirm publication now'),undefined,'editing must close the reviewed snapshot');
 assert.equal(h.writes.length,0);
});
test('a never-published draft can be discarded only after confirmation',async()=>{
 const h=await editor(ready(),'en',true,{status:'draft',publishedVersion:0,revision:1,canDiscard:true});
 const button=label=>h.elements().find(n=>n.type==='button'&&n.props.children===label);
 assert.ok(button('Discard draft'));
 button('Discard draft').props.onClick();h.render();
 assert.equal(h.discards.length,0,'opening the review must not discard');
 assert.equal(button('Confirm discard').props.disabled,true);
 const review=h.elements().find(n=>n.type==='input'&&n.props.type==='checkbox');
 review.props.onChange({target:{checked:true}});h.render();
 assert.equal(button('Confirm discard').props.disabled,false);
 await button('Confirm discard').props.onClick();h.render();
 assert.equal(h.discards.length,1);
 assert.equal(h.discards[0][0],'guide');
 assert.equal(h.discards[0][1],1);
 assert.match(h.text(),/Draft discarded/);
 assert.ok(h.elements().some(n=>n.type==='a'&&n.props.href==='/en/studio/guides'));
});
test('legacy summary editing never offers an unverified discard or an unsupported walk control',async()=>{
 for(const [status,revision] of [['published',0],['published',1],['draft',1]]){
  const h=await editor({...ready(),content:null},'en',true,{status,revision,publishedVersion:0,walkSupport:'legacy',canDiscard:false});
  const button=label=>h.elements().find(n=>n.type==='button'&&n.props.children===label);
  assert.equal(button('Discard draft'),undefined);
  assert.equal(button('Set up a three-stop walk'),undefined);
  assert.equal(h.elements().find(n=>n.type==='select'),undefined);
  assert.match(h.text(),/Walk destinations and field directions are unavailable/);
  if(status==='published'){
   assert.equal(button('Unpublish guide').props.disabled,revision===0);
   assert.match(h.text(),/published summary stays visible/);
  }
 }
});
test('adding a day cannot silently remove authored walking directions',async()=>{
 const payload=ready(),day=payload.content.days[0];
 day.stops=Array.from({length:3},()=>({...stop(),walkStopId:crypto.randomUUID()}));
 day.fieldDirections={...fieldDirections.alignFieldDirections(day.stops),meeting:'Keep this meeting point'};
 const h=await editor(payload,'en',true,{status:'draft',revision:1,publishedVersion:0,walkSupport:'available'});
 h.elements().find(n=>n.type==='button'&&n.props.children==='Add day').props.onClick();h.render();
 assert.match(h.text(),/Remove field directions before changing/);
 assert.equal(h.elements().filter(n=>n.props?.['data-testid']==='editor-day').length,1);
 assert.ok(h.elements().some(n=>n.props?.field?.meeting==='Keep this meeting point'));
});

test('published guides are not offered discard',async()=>{
 const h=await editor(ready(),'en',true,{status:'published',publishedVersion:2,revision:3});
 const button=label=>h.elements().find(n=>n.type==='button'&&n.props.children===label);
 assert.equal(button('Discard draft'),undefined);
 assert.ok(button('Unpublish guide'));
});
test('unpublish requires explicit confirmation and preserves version history',async()=>{
 const h=await editor(ready(),'en',true,{status:'published',publishedVersion:2,revision:3});
 const button=label=>h.elements().find(n=>n.type==='button'&&n.props.children===label);
 assert.ok(button('Unpublish guide'));
 button('Unpublish guide').props.onClick();h.render();
 assert.equal(h.unpublishes.length,0,'opening the review must not unpublish');
 assert.equal(button('Confirm unpublish now').props.disabled,true);
 const review=h.elements().find(n=>n.type==='input'&&n.props.type==='checkbox');
 review.props.onChange({target:{checked:true}});h.render();
 assert.equal(button('Confirm unpublish now').props.disabled,false);
 await button('Confirm unpublish now').props.onClick();h.render();
 assert.equal(h.unpublishes.length,1);
 assert.equal(h.unpublishes[0][0],'guide');
 assert.equal(h.unpublishes[0][1],3);
 assert.match(h.text(),/Guide unpublished/);
 assert.equal(button('Unpublish guide'),undefined);
 assert.equal(button('View published guide'),undefined);
 assert.match(h.text(),/Unpublished · version 2 history/);
});
test('an unpublished guide reload shows its history and offers no public link',async()=>{
 const h=await editor(ready(),'en',true,{status:'draft',publishedVersion:2,revision:3});
 const button=label=>h.elements().find(n=>n.type==='button'&&n.props.children===label);
 assert.match(h.text(),/Unpublished · version 2 history/);
 assert.equal(button('View published guide'),undefined);
 assert.equal(button('Unpublish guide'),undefined);
});
test('a complete saved route publishes once and an uncertain retry retains its original request',async()=>{
 const h=await editor(ready());const button=label=>h.elements().find(n=>n.type==='button'&&n.props.children===label);
 assert.equal(button('Publish structured version').props.disabled,false);
 await button('Publish structured version').props.onClick();h.render();
 const review=h.elements().find(n=>n.type==='input'&&n.props.type==='checkbox');
 assert.ok(review,'publication must offer an explicit review checkbox');
 review.props.onChange({target:{checked:true}});h.render();
 await button('Confirm publication now').props.onClick();h.render();
 await button('Retry same action').props.onClick();h.render();
 assert.equal(h.writes.length,2);assert.deepEqual(h.writes[0],h.writes[1]);
});
