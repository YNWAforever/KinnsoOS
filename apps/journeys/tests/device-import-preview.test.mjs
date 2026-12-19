import * as validation from '../lib/api/validation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createContext,runInContext} from 'node:vm';
import {transform} from 'esbuild';
import * as storage from '../lib/trips/guest-drafts.ts';
import {previewLocalImport} from '../lib/trips/import.ts';

const compiled=await transform(await readFile(new URL('../app/travel/ImportPreview.tsx',import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic',target:'es2022'});
const draft=()=>storage.guideDraft({id:'guide-one',version:1,title:'My saved device walk',days:[{offset:0,title:'Day one',stops:[{title:'Temple',startMinuteOfDay:null,durationMinutes:null}]}]},'device-one','guest-one','UTC');
function surface(rows,actorId=null,readGuestTrips=async()=>rows,locale='en'){
 const states=[],refs=[],effects=[],responses=[],bodies=[],actors=[];let cursor=0,tree,reads=0,requests=0;
 const editor=()=>null;
 const jsx=(type,props,key)=>({type,props:{...props,...(key===undefined?{}:{key})}}),module={exports:{}};
 runInContext(compiled.code,createContext({module,exports:module.exports,crypto,require:name=>{
  if(name==='../../lib/api/validation')return validation;
  if(name==='react')return{useState:initial=>{const i=cursor++;if(!(i in states))states[i]=initial;return[states[i],value=>{states[i]=typeof value==='function'?value(states[i]):value}]},useRef:initial=>{const i=cursor++;return refs[i]??(refs[i]={current:initial})},useLayoutEffect:(run,deps)=>{const i=cursor++,old=effects[i];if(!old||deps.some((v,j)=>v!==old.deps[j]))effects[i]={run,deps,cleanup:old?.cleanup,pending:true}}};
  if(name==='react/jsx-runtime')return{jsx,jsxs:jsx};
  if(name==='next/link')return{__esModule:true,default:'a'};
  if(name==='./ui')return{useApp:()=>({t:(en,zh)=>locale==='en'?en:zh,href:path=>'/en/'+path})};
  if(name==='./GuestPlanner')return{GuestPlanner:editor};
  if(name==='../../lib/trips/import')return{previewLocalImport};
  if(name==='../../lib/trips/guest-drafts')return{...storage,readGuestTrips:async()=>{reads++;return readGuestTrips()}};
  if(name==='../../lib/trips/repository')return{request:(_path,_method,body,_signal,actor)=>{requests++;bodies.push(body);actors.push(actor);return new Promise(resolve=>responses.push(resolve))}};
  return{};
 }}));
 const render=()=>{cursor=0;tree=module.exports.ImportPreview({actorId});for(const effect of effects)if(effect?.pending){effect.pending=false;effect.cleanup?.();effect.cleanup=effect.run()}};
 const nodes=node=>!node||typeof node!=='object'?[]:[node,...[node.props?.children].flat(Infinity).flatMap(nodes)];
 const button=name=>nodes(tree).find(el=>el.type==='button'&&(el.props['aria-label']??el.props.children)===name);
 render();return{render,button,nodes:()=>nodes(tree),editor:()=>nodes(tree).find(el=>el.type===editor),reads:()=>reads,requests:()=>requests,bodies,actors,responses,actor:next=>{actorId=next;render();render()}};
}
test('explicit device preview keeps valid drafts and reports unreadable copies without importing',async()=>{
 const good=draft(),bad={...good,id:'device-bad',title:{not:'text'}},foreign={...good,id:'account-copy',ownerId:'account-A'};
 const view=surface([null,bad,foreign,good]);assert.equal(view.reads(),0,'device copies require an explicit user action');
 assert.ok(view.nodes().some(el=>el.type==='h2'&&el.props.children==='Saved on this device'));
 assert.equal(view.nodes().some(el=>el.props?.children===good.title),false);
 await view.button('Show saved trips').props.onClick();
 const {render}=view,nodes=view.nodes;
 assert.doesNotThrow(render,'damaged IndexedDB rows cannot crash the recovery surface');
 assert.deepEqual(nodes().filter(el=>el.type==='li').map(el=>el.props.children[0].props.children),['My saved device walk']);
 assert.match(nodes().find(el=>el.props?.role==='status').props.children,/could not be previewed/i);
 view.button('Review for account import · '+good.title).props.onClick();render();
 assert.ok(nodes().find(el=>el.type==='a'&&el.props.href==='/en/sign-in?next=%2Fen%2Ftrips'));
 assert.equal(nodes().some(el=>el.type==='button'&&el.props.children==='Confirm import to this account'),false);
 assert.equal(view.requests(),0,'preview and cancellation cannot perform an import');
});
for(const kind of ['incomplete','large'])test(`${kind} safe device copies stay selectable but cannot import before repair`,async()=>{
 const row=draft();if(kind==='incomplete')row.days[0].stops[0].title='   ';
 else{const stop={...row.days[0].stops[0],travellerNote:'x'.repeat(4000)};row.days=Array.from({length:3},(_,offset)=>({offset,title:'Day',stops:Array.from({length:25},()=>structuredClone(stop))}));}
 const view=surface([row],'account-A');await view.button('Show saved trips').props.onClick();view.render();
 const select=view.button('Review for account import · '+row.title);assert.ok(select,'saved editing drafts cannot silently disappear');
 select.props.onClick();view.render();assert.ok(view.nodes().find(el=>el.props?.role==='alert'));
 assert.ok(view.button('Continue editing · '+row.title),'repair must not depend on a readable source guide');
 assert.equal(view.nodes().some(el=>el.type==='button'&&el.props.children==='Confirm import to this account'),false);
 assert.equal(view.requests(),0);assert.equal(row.days[0].stops[0].travellerNote,kind==='large'?'x'.repeat(4000):'');
});

for(const actorId of [null,'account-A'])test(`explicit ${actorId?'signed-in':'anonymous'} repair keeps the selected device identity and returns to the shelf without importing`,async()=>{
 const row=draft();row.days[0].stops[0].title='';row.days[0].stops[0].travellerNote='Personal note retained after source withdrawal';
 const view=surface([row],actorId);await view.button('Show saved trips').props.onClick();view.render();
 const repair=view.button('Continue editing · '+row.title);assert.ok(repair,'source-independent editor entry is required');repair.props.onClick();view.render();
 const editor=view.editor();assert.ok(editor);assert.equal(editor.props.focusHeading,true);assert.equal(editor.props.initialDraft.id,row.id);assert.equal(editor.props.initialDraft.ownerId,'guest-one');assert.equal(editor.props.initialDraft.source.version,1);assert.equal(editor.props.actorId,actorId);assert.equal(editor.props.guide,undefined,'do not invent a published guide from stored client source claims');
 assert.equal(view.nodes().some(el=>el.type==='button'&&el.props.children==='Confirm import to this account'),false);
 assert.equal(view.button('Show saved trips').props.disabled,true,'another read cannot replace an active editor');
 const saved=structuredClone(editor.props.initialDraft);saved.days[0].stops[0].title='My repaired personal stop';editor.props.onSaved(saved);view.render();
 assert.equal(view.editor(),undefined);assert.equal(view.nodes().some(el=>el.props?.role==='alert'),false);
 assert.equal(view.nodes().some(el=>el.type==='button'&&el.props.children==='Confirm import to this account'),false);
 assert.equal(view.requests(),0,'storage acknowledgement returns to the shelf, never imports automatically');assert.equal(row.days[0].stops[0].title,'','the supplied original is never mutated');
 view.button('Continue editing · '+row.title).props.onClick();view.render();assert.equal(view.editor().props.initialDraft.days[0].stops[0].title,'My repaired personal stop');
});

test('account changes hide the preserved device editor until explicit resume without changing its local key',async()=>{
 const row=draft(),view=surface([row],'account-A');await view.button('Show saved trips').props.onClick();view.render();view.button('Continue editing · '+row.title).props.onClick();view.render();
 const key=view.editor().props.key;view.actor(null);assert.ok(view.editor(),'device editor remains mounted outside account invalidation');assert.equal(view.editor().props.key,key,'account changes cannot replace local editing state');assert.ok(view.nodes().find(el=>el.type==='div'&&el.props.hidden===true),'unsaved notes are hidden after an identity change');
 const resume=view.nodes().find(el=>el.type==='button'&&el.props.children==='Continue editing this device draft');assert.ok(resume,'the next identity must explicitly choose to recover');resume.props.onClick();view.render();assert.equal(view.nodes().some(el=>el.type==='div'&&el.props.hidden===true),false);
 view.actor('account-B');assert.equal(view.editor().props.key,key);assert.ok(view.nodes().find(el=>el.type==='div'&&el.props.hidden===true));assert.equal(view.requests(),0);
 view.button('Continue editing this device draft').props.onClick();view.render();
 view.editor().props.onSaved(row);view.render();
 assert.ok(view.button('Review for account import · '+row.title));
 assert.equal(view.reads(),1);
});

test('an old confirmation button cannot start an import for a different account',async()=>{
 const row=draft(),view=surface([row],'account-A');
 const {button}=view;
 await button('Show saved trips').props.onClick();view.render();
 button('Review for account import · '+row.title).props.onClick();view.render();
 const confirm=button('Confirm import to this account');
 view.actor('account-B');
 void confirm.props.onClick();
 assert.equal(view.requests(),0);
});

test('a completed account import cannot report the previous actor receipt after a session change',async()=>{
 const row=draft(),view=surface([row],'account-A');const {button}=view;
 await button('Show saved trips').props.onClick();view.render();button('Review for account import · '+row.title).props.onClick();view.render();const pending=button('Confirm import to this account').props.onClick();view.render();assert.equal(view.requests(),1);
 assert.equal(view.actors[0],'account-A','bind the import to the actor who confirmed the preview');
 view.actor('account-B');view.responses[0]({ok:true,data:{id:'391e64b1-943d-491a-b411-a8456fd39ff3',revision:1,pendingPhotos:[]}});await pending;view.render();assert.equal(view.nodes().some(el=>el.props?.role==='status'&&/imported to your account/.test(el.props.children)),false,'late A receipt cannot appear in B');assert.equal(view.nodes().some(el=>el.type==='a'&&el.props.children==='Open saved trip'),false,'late A receipt link cannot appear in B');assert.equal(button('Confirm import to this account'),undefined,'new actor must make a new explicit selection');
 await button('Show saved trips').props.onClick();view.render();button('Review for account import · '+row.title).props.onClick();view.render();const next=button('Confirm import to this account').props.onClick();assert.equal(view.actors[1],'account-B');assert.notEqual(view.bodies[0].requestId,view.bodies[1].requestId);view.responses[1]({ok:true,data:{pendingPhotos:[]}});await next;
});

test('only a confirmed receipt links to the owned trip and the link clears on switch',async()=>{
 const row=draft(),view=surface([row],'account-A'),id='391e64b1-943d-491a-b411-a8456fd39ff3';
 const {button}=view;
 const link=()=>view.nodes().find(node=>node.type==='a'&&node.props.children==='Open saved trip');
 await button('Show saved trips').props.onClick();view.render();
 button('Review for account import · '+row.title).props.onClick();view.render();
 const save=button('Confirm import to this account').props.onClick();view.render();
 assert.equal(link(),undefined);
 view.responses[0]({ok:true,data:{id,revision:1,pendingPhotos:[]}});await save;view.render();
 assert.equal(link()?.props.href,'/en/trips/'+id);
 view.actor('account-B');
 assert.equal(link(),undefined);
});

test('selecting another draft clears the previous saved-trip receipt and reselecting does not revive it',async()=>{
 const first=draft(),second={...structuredClone(first),id:'device-two',title:'Second device walk'};
 const view=surface([first,second],'account-A'),id='391e64b1-943d-491a-b411-a8456fd39ff3';
 const {button}=view;
 const link=()=>view.nodes().find(node=>node.type==='a'&&node.props.children==='Open saved trip');
 await button('Show saved trips').props.onClick();view.render();
 button('Review for account import · '+first.title).props.onClick();view.render();
 const save=button('Confirm import to this account').props.onClick();view.render();
 view.responses[0]({ok:true,data:{id,revision:1,pendingPhotos:[]}});await save;view.render();
 assert.equal(link()?.props.href,'/en/trips/'+id);
 button('Review for account import · '+second.title).props.onClick();view.render();
 assert.equal(link(),undefined,'a receipt for draft A cannot point at A while draft B is selected');
 button('Review for account import · '+first.title).props.onClick();view.render();
 assert.equal(link(),undefined,'the stale receipt is cleared rather than restored on reselection');
});

test('starting a fresh device read clears a receipt before the read resolves',async()=>{
 const first=draft(),second={...structuredClone(first),id:'device-two',title:'Second device walk'};
 const pending=Promise.withResolvers();let reads=0,id='391e64b1-943d-491a-b411-a8456fd39ff3';
 const view=surface([first],'account-A',async()=>{reads++;return reads===1?[first]:pending.promise});
 const {button}=view;
 const link=()=>view.nodes().find(node=>node.type==='a'&&node.props.children==='Open saved trip');
 await button('Show saved trips').props.onClick();view.render();
 button('Review for account import · '+first.title).props.onClick();view.render();
 const save=button('Confirm import to this account').props.onClick();view.render();
 view.responses[0]({ok:true,data:{id,revision:1,pendingPhotos:[]}});await save;view.render();
 assert.equal(link()?.props.href,'/en/trips/'+id);
 const reread=button('Show saved trips').props.onClick();view.render();
 assert.equal(link(),undefined,'a new read invalidates the old selection receipt immediately');
 pending.resolve([first,second]);await reread;view.render();
 assert.equal(link(),undefined);
 assert.equal(reads,2);
});

test('Hong Kong Chinese shelf offers both actions after explicit disclosure',async()=>{
 const row=draft(),view=surface([row],null,undefined,'zh-HK');
 assert.ok(view.nodes().some(el=>el.props?.children==='已儲存在此裝置'));
 await view.button('顯示已儲存的行程').props.onClick();view.render();
 assert.equal(view.button('繼續編輯 · '+row.title).props.children,'繼續編輯');
 assert.equal(view.button('核對匯入帳戶 · '+row.title).props.children,'核對匯入帳戶');
});

test('review requires confirmation and editing clears review until explicitly selected again',async()=>{
 const row=draft(),view=surface([row],'account-A'),{button,render}=view;
 await button('Show saved trips').props.onClick();render();
 assert.equal(button(row.title),undefined);
 button('Review for account import · '+row.title).props.onClick();render();
 assert.ok(button('Confirm import to this account'));
 button('Continue editing · '+row.title).props.onClick();render();
 assert.deepEqual(view.editor().props.initialDraft,row);
 assert.equal(button('Confirm import to this account'),undefined);
 view.editor().props.onSaved({...row,title:'Updated'});render();
 assert.ok(button('Continue editing · Updated'));
 assert.equal(button('Confirm import to this account'),undefined);
 assert.equal(view.requests(),0);
});

test('a failed reread clears review immediately and keeps it cleared',async()=>{
 const row=draft(),pending=Promise.withResolvers();
 const view=surface([row],'account-A',()=>view.reads()===1?[row]:pending.promise),{button,render}=view;
 await button('Show saved trips').props.onClick();render();
 button('Review for account import · '+row.title).props.onClick();render();
 assert.ok(button('Confirm import to this account'));
 const read=button('Show saved trips').props.onClick();render();
 assert.equal(button('Confirm import to this account'),undefined);
 pending.reject(Error('unavailable'));await read;render();
 assert.equal(button('Confirm import to this account'),undefined);
 assert.equal(view.requests(),0);
});
