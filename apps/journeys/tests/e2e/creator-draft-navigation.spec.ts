import {test,expect} from '@playwright/test';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

// Real editor, navigation provider, React and native dialog. Only Next routing
// and HTTP transport are isolated here; these tests do not claim DB acceptance.
let bundle:string,pickerCss:string;
const id='11111111-1111-4111-8111-111111111111';
test.beforeAll(async()=>{
 const result=await build({stdin:{contents:`
  import React,{useEffect,useInsertionEffect,useLayoutEffect} from 'react';import{createRoot}from'react-dom/client';import Link from 'next/link';
  import{CreatorEditor}from'./app/travel/CreatorWorkspace';
  import{GuestPlanner}from'./app/travel/GuestPlanner';
  import{AppContext}from'./app/travel/ui';
  import{UnsavedDraftNavigationProvider,useUnsavedDraftGuard,useDraftNavigation}from'./app/travel/UnsavedDraftGuard';
  import{usePathname}from'next/navigation';
  function Device(){useUnsavedDraftGuard({dirty:true,busy:false,scopeKey:'device',saveLatest:async()=>true});return <a href="/en/explore">Leave device editor</a>}
  function LeaveAction(){const leave=useDraftNavigation();return <button onClick={()=>leave('/en/explore')}>Leave through action</button>}
  function App(){const path=usePathname(),locale=path.startsWith('/zh-HK')?'zh-HK':'en';return <AppContext.Provider value={{locale,t:(en,zh)=>locale==='en'?en:zh,href:p=>'/'+locale+'/'+p}}><UnsavedDraftNavigationProvider>{location.search==='?guest'?<GuestPlanner guide={{id:'guest-guide',version:1,title:'Owned device route',days:[{offset:0,title:'Day',stops:[{title:'Owned stop',description:'Owned source',startMinuteOfDay:null,durationMinutes:null}]}]}}/>:location.search==='?device'?<Device/>:(path.endsWith('/edit')||path.endsWith('/new'))?<><CreatorEditor key={path} actorId={document.getElementById('root').dataset.actor} path={path.split('/').slice(2).join('/')}/><LeaveAction/></>:<><h1>Guide list</h1><Link href={'/'+locale+'/studio/guides/${id}/edit'}>Open editor</Link><Link href={'/'+locale+'/studio/guides/new'}>Open new editor</Link></>}</UnsavedDraftNavigationProvider></AppContext.Provider>}
  // Next installs parent history wrappers in a passive effect and restores bound
  // methods on cleanup. StrictMode must not leave an obsolete guard in that chain.
  function EarlyHistoryWrite(){useEffect(()=>{history.replaceState(null,'',location.href);window.earlyHistoryWritten=true;},[]);return null;}
  function EarlyLayoutHistoryWrite(){useLayoutEffect(()=>{history.replaceState(null,'',location.href);window.earlyLayoutHistoryWritten=true;},[]);return null;}
  function FrameworkHistory({children}){
   useInsertionEffect(()=>{history.replaceState({...history.state,__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:history.state?.__PRIVATE_NEXTJS_INTERNALS_TREE??{fixture:'router-state'}},'');},[]);
   useEffect(()=>{
   if(window.skipFrameworkHistory)return;
   const push=history.pushState.bind(history),replace=history.replaceState.bind(history);
   // Mirror Next's internal-write bypass. Insertion seeds metadata; the
   // passive wrapper must not repair metadata erased by an earlier child.
   const state=data=>data?.__NA||data?._N?data:{...data,__NA:history.state?.__NA,__PRIVATE_NEXTJS_INTERNALS_TREE:history.state?.__PRIVATE_NEXTJS_INTERNALS_TREE};
   history.pushState=(data,...args)=>push(state(data),...args);
   history.replaceState=(data,unused,url)=>{const before=location.pathname;replace(state(data),unused,url);if(before!==location.pathname)dispatchEvent(new PopStateEvent('popstate',{state:history.state}));};
   const pop=event=>{if(event.state&&!event.state.__NA)location.reload();};window.addEventListener('popstate',pop);
   return()=>{history.pushState=push;history.replaceState=replace;window.removeEventListener('popstate',pop);};
  },[]);return <>{location.search==='?early-history'&&<EarlyHistoryWrite/>}{location.search==='?layout-history'&&<EarlyLayoutHistoryWrite/>}{children}</>;}
  createRoot(document.getElementById('root')).render(<React.StrictMode><FrameworkHistory><App/></FrameworkHistory></React.StrictMode>);
 `,resolveDir:fileURLToPath(new URL('../../',import.meta.url)),loader:'tsx'},bundle:true,write:false,outdir:'fixture-output',format:'iife',jsx:'automatic',plugins:[{name:'framework-boundaries',setup(b){
  b.onResolve({filter:/^next\/(navigation|link)$/},args=>({path:args.path,namespace:'framework'}));
  b.onLoad({filter:/.*/,namespace:'framework'},args=>({loader:'tsx',resolveDir:fileURLToPath(new URL('../../',import.meta.url)),contents:args.path==='next/navigation'?`
   import{useSyncExternalStore}from'react';
   const subscribe=fn=>{window.addEventListener('popstate',fn);return()=>window.removeEventListener('popstate',fn)};
   export const usePathname=()=>useSyncExternalStore(subscribe,()=>location.pathname);
   export const router={push:path=>{history.pushState(null,'',path);dispatchEvent(new PopStateEvent('popstate'))},refresh(){}};
   export const useRouter=()=>router;
  `:`import React from'react';import{router}from'next/navigation';export default function Link({href,children,...props}){return <a href={href} {...props} onClick={event=>{event.preventDefault();router.push(href)}}>{children}</a>}`}));
  b.onLoad({filter:/CreatorWorkspace\.tsx$/},async args=>({loader:'tsx',contents:await readFile(args.path,'utf8')+'\nexport {CreatorEditor};'}));
 }}]});
 bundle=result.outputFiles[0].text;
 pickerCss=result.outputFiles.find(file=>file.path.endsWith('.css'))?.text ?? '';
});

for(const locale of ['en','zh-HK']){
 const label=(en:string,zh:string)=>locale==='en'?en:zh;
 const walkDestination={slug:label('taipei','hong-kong'),name:label('Taipei','香港')};
 async function fixture(page:import('@playwright/test').Page,save?:(body:any)=>Promise<any>,historyFixture=false,isNew=false,prehydration=false){
  let draft={id,revision:1,walkSupport:'available',publishedVersion:0,sourceChanged:false,status:'draft',payload:{title:'Saved authored title',city:'Kyoto',summary:'Authored summary',content:{days:[]}}};
  const commands:any[]=[];
  await page.route('**/*',async route=>{
   if(route.request().isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script>window.nativeHistory={push:history.pushState.bind(history),replace:history.replaceState.bind(history)};if(location.hash==="#prehydration"){history.replaceState(null,"","/'+locale+'/studio/guides");history.pushState(null,"","/'+locale+'/studio/guides/'+id+'/edit");}</script><script src="/fixture.js"></script>'});
   const {pathname}=new URL(route.request().url());
   if(pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:bundle});
   if(pathname==='/api/creator/guides'&&new URL(route.request().url()).searchParams.get('capabilities')==='walk'){
    return route.fulfill({json:{ok:true,data:{walkSupport:'available'}}});
   }
   if(pathname==='/api/creator/destinations'&&route.request().method()==='GET'){
    return route.fulfill({json:{ok:true,data:{destinations:[walkDestination]}}});
   }
   if(pathname.startsWith('/api/creator/guides/')){
    if(route.request().method()==='PUT'){
     const body=route.request().postDataJSON();commands.push(body);
     const error=await save?.(body);
     if(error)return route.fulfill({status:503,json:error});
     draft={...draft,id:pathname.split('/').at(-1)!,revision:draft.revision+1,payload:body.payload};
    }
    return route.fulfill({json:{ok:true,data:draft}});
   }
   throw Error('Unexpected fixture request: '+route.request().url());
  });
  const editorURL='http://127.0.0.1:3491/'+locale+'/studio/guides/'+(isNew?'new':id+'/edit');
  if(historyFixture){
   await page.goto('http://127.0.0.1:3491/'+locale+'/studio/guides');
   await page.getByRole('link',{name:isNew?'Open new editor':'Open editor',exact:true}).click();
   await expect(page.getByTestId('creator-editor')).toBeVisible();
   await page.evaluate(()=>{history.pushState({fixture:'forward'},'','/en/explore');dispatchEvent(new PopStateEvent('popstate'));});
   await expect(page.getByTestId('creator-editor')).toHaveCount(0);
   await page.goBack();
  }else await page.goto(editorURL+(prehydration?'#prehydration':''));
  const title=page.getByLabel(label('Guide title','攻略名稱'),{exact:true});
  await expect(title).toHaveValue(isNew?'':'Saved authored title');
  // Keep the existing 900ms debounce deterministic while testing the navigation
  // that happens before it fires. Manual saves still use the actual handler.
  await page.clock.install({time:new Date('2026-10-01T00:00:00Z')});await page.clock.pauseAt(new Date('2026-10-01T00:00:01Z'));
  return{title,commands,draft:()=>draft,back:()=>page.getByRole('link',{name:label('Back to guides','返回攻略'),exact:true}).click(),dialog:page.getByRole('dialog',{name:label('Unsaved guide draft','未保存的攻略草稿'),exact:true})};
 }

 test(`a manual save after autosave does not write an identical revision (${locale})`,async({page})=>{
  const h=await fixture(page);
  const save=page.getByRole('button',{name:label('Save draft','保存草稿'),exact:true});
  const status=page.getByTestId('creator-editor').getByRole('status');
  await h.title.fill('Already saved by the timer');
  await page.clock.runFor(950);
  await expect(status).toHaveText(label('Draft saved.','草稿已保存。'));
  expect(h.commands).toHaveLength(1);
  await save.click();
  await expect(status).toHaveText(label('Draft saved.','草稿已保存。'));
  await h.title.fill('A distinct second edit');
  await save.click();
  await expect(status).toHaveText(label('Draft saved.','草稿已保存。'));
  expect(h.commands.map(c=>c.payload.title)).toEqual(['Already saved by the timer','A distinct second edit']);
  expect(h.commands[1].expectedRevision).toEqual(h.commands[0].expectedRevision+1);
 });

 test(`three-stop private walk preview follows the editor order on mobile (${locale})`,async({page}, testInfo)=>{
  await page.setViewportSize({width:390,height:844});
  const h=await fixture(page,undefined,false,true);
  for(const file of ['globals.css','travel/workbench.css','travel/destination-walk.css']) {
   await page.addStyleTag({path:fileURLToPath(new URL('../../app/'+file,import.meta.url))});
  }
  await h.title.fill(label('A morning in Xinyi','西九海濱散步'));
  await page.getByRole('textbox',{name:label('Destination','目的地'),exact:true}).fill(walkDestination.name);
  await page.getByRole('group',{name:label('Destination walk','目的地路線')}).getByRole('combobox').selectOption(walkDestination.slug);
  const titles=page.getByLabel(label('Stop title','站點名稱'),{exact:true});
  const notes=page.getByLabel(label('Public description','公開描述'),{exact:true});
  const names=locale==='en'?['City Hall Station','Xinyi shopping district','Taipei 101']:['M+ 博物館','藝術公園','香港故宮文化博物館'];
  const directions=locale==='en'?['Start at the station concourse.','Follow the pedestrian walkway.','Finish outside the tower.']:['從博物館外圍出發，沿公共通道前行。','走到藝術公園，在草地旁稍作休息。','沿海濱長廊步行至博物館一帶。'];
  await titles.first().fill(names[0]);
  await page.getByRole('button',{name:label('Set up a three-stop walk','建立三站步行路線')}).click();
  await expect(titles).toHaveCount(3);await expect(titles.first()).toHaveValue(names[0]);
  for(let i=0;i<3;i++){await titles.nth(i).fill(names[i]);await notes.nth(i).fill(directions[i]);}
  const saveDraft = page.getByRole('button',{name:label('Save draft','保存草稿'),exact:true});
  await saveDraft.click();
  await expect.poll(()=>h.commands.length).toBe(1);
  expect(h.commands[0].payload.destinationSlug).toBe(walkDestination.slug);
  const firstIds = h.commands[0].payload.content.days[0].stops.map((stop:{walkStopId:string})=>stop.walkStopId);
  expect(new Set(firstIds).size).toBe(3);
  for (const id of firstIds) expect(id).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page).toHaveURL(/\/edit$/);
  await expect(titles.nth(2)).toHaveValue(names[2]);
  await page.getByRole('button',{name:label('Preview','預覽'),exact:true}).click();
  const preview=page.getByRole('region',{name:label('Guide preview','攻略預覽')});
  await expect(preview.getByRole('heading',{level:4})).toHaveText(names);
  await expect(preview.getByText(directions[1])).toBeVisible();
  expect((await preview.boundingBox())!.width).toBeLessThanOrEqual(390);
  await preview.screenshot({path:testInfo.outputPath('private-walk-preview.png'),animations:'disabled'});
  await page.getByRole('button',{name:label('Move stop down','站點下移'),exact:true}).first().click();
  await expect(preview.getByRole('heading',{level:4})).toHaveText([names[1],names[0],names[2]]);
  await notes.nth(1).fill(label('Use the marked entrance.','從有指示牌的入口前往。'));
  await expect(preview.getByText(label('Use the marked entrance.','從有指示牌的入口前往。'))).toBeVisible();
  await titles.nth(1).fill(names[1]);
  await saveDraft.click();
  await expect.poll(()=>h.commands.length).toBe(2);
  expect(h.commands[1].payload.content.days[0].stops.map((stop:{walkStopId:string})=>stop.walkStopId)).toEqual([firstIds[1],firstIds[0],firstIds[2]]);
 });

 test(`a new creator guide saves and leaves without a route-change race (${locale})`,async({page})=>{
  const h=await fixture(page,undefined,false,true);await h.title.fill('First saved guide');await h.back();
  await h.dialog.getByRole('button',{name:label('Save and leave','保存後離開'),exact:true}).click();
  await expect(page.getByRole('heading',{name:'Guide list',exact:true})).toBeVisible();
  expect(h.commands).toHaveLength(1);expect(h.draft().payload.title).toBe('First saved guide');
 });

 test(`canceling a new-guide leave keeps its acknowledged edit URL (${locale})`,async({page})=>{
  let release!:()=>void,received!:()=>void;const held=new Promise<void>(r=>release=r),started=new Promise<void>(r=>received=r);
  const h=await fixture(page,async()=>{received();await held;},false,true);
  try{
   await h.title.fill('Saved new guide after cancel');await h.back();
   await h.dialog.getByRole('button',{name:label('Save and leave','保存後離開'),exact:true}).click();await started;
   await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();release();
   await expect(page).toHaveURL(new RegExp('/'+locale+'/studio/guides/[^/]+/edit$'));
   await expect(h.title).toHaveValue('Saved new guide after cancel');expect(h.commands).toHaveLength(1);
  }finally{release();}
 });

 for(const startsBeforeLeave of [false,true])for(const choice of ['discard','continue','escape'] as const)test(`autosave acknowledgement keeps the leave dialog open (${locale}, startsBeforeLeave=${startsBeforeLeave}, choice=${choice})`,async({page})=>{
  let release!:()=>void,received!:()=>void;const held=new Promise<void>(r=>release=r),started=new Promise<void>(r=>received=r);
  const h=await fixture(page,async()=>{received();await held;},false,true);
  try{
   await h.title.fill('Autosaved while deciding');
   if(startsBeforeLeave){await page.clock.runFor(900);await started;}
   await h.back();await expect(h.dialog).toBeVisible();
   if(!startsBeforeLeave){await page.clock.runFor(900);await started;}
   release();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText(label('Draft saved.','草稿已保存。'));
   await expect(h.dialog).toBeVisible();await expect(page).toHaveURL(new RegExp('/'+locale+'/studio/guides/new$'));
   await expect(h.title).toHaveValue('Autosaved while deciding');
   if(choice==='discard'){
    await h.dialog.getByRole('button',{name:label('Discard unsaved edits','放棄未保存修改'),exact:true}).click();
    await expect(page.getByRole('heading',{name:'Guide list',exact:true})).toBeVisible();
   }else{
    if(choice==='escape')await page.keyboard.press('Escape');else await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();
    await expect(h.dialog).not.toBeVisible();
    await expect(page).toHaveURL('http://127.0.0.1:3491/'+locale+'/studio/guides/'+h.draft().id+'/edit');
    await expect(h.title).toHaveValue('Autosaved while deciding');
    expect(await page.evaluate(()=>history.state.__NA)).toBe(true);
    await page.reload();await expect(h.title).toHaveValue('Autosaved while deciding');
   }
   expect(h.commands).toHaveLength(1);
  }finally{release();}
 });

 test(`a manual save acknowledged during leave keeps the dialog and editor mounted (${locale})`,async({page})=>{
  let release!:()=>void,received!:()=>void;const held=new Promise<void>(r=>release=r),started=new Promise<void>(r=>received=r);
  const h=await fixture(page,async()=>{received();await held;},false,true);
  try{
   await h.title.fill('Manual save during leave');
   await page.getByRole('button',{name:label('Save draft','保存草稿'),exact:true}).click();await started;
   await h.back();await expect(h.dialog).toBeVisible();release();
   await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText(label('Draft saved.','草稿已保存。'));
   await expect(h.dialog).toBeVisible();await expect(page).toHaveURL(new RegExp('/'+locale+'/studio/guides/new$'));
   await expect(h.title).toHaveValue('Manual save during leave');
   await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();
   await expect(page).toHaveURL('http://127.0.0.1:3491/'+locale+'/studio/guides/'+h.draft().id+'/edit');
   await page.reload();await expect(h.title).toHaveValue('Manual save during leave');expect(h.commands).toHaveLength(1);
  }finally{release();}
 });

 test(`continuing after an older autosave retains the newer creator edits (${locale})`,async({page})=>{
  let release!:()=>void,received!:()=>void;const held=new Promise<void>(r=>release=r),started=new Promise<void>(r=>received=r);
  const h=await fixture(page,async()=>{received();await held;},false,true);
  try{
   await h.title.fill('Earlier autosaved title');await page.clock.runFor(900);await started;
   await h.title.fill('Newer unsaved title');await h.back();await expect(h.dialog).toBeVisible();
   release();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText(label('Earlier edits saved; newer changes pending.','較早修改已保存，新修改仍待保存。'));
   await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();
   await expect(h.title).toHaveValue('Newer unsaved title');await expect(page).toHaveURL(new RegExp('/'+locale+'/studio/guides/new$'));
   await page.clock.runFor(900);await expect(page).toHaveURL('http://127.0.0.1:3491/'+locale+'/studio/guides/'+h.draft().id+'/edit');
   await expect(h.title).toHaveValue('Newer unsaved title');expect(h.commands).toHaveLength(2);
   await page.reload();await expect(h.title).toHaveValue('Newer unsaved title');
  }finally{release();}
 });

 for(const direction of ['back','forward'] as const)for(const newerEdits of [false,true])test(`autosave cannot canonicalize during ${direction} restoration (${locale}, newerEdits=${newerEdits})`,async({page})=>{
  let release!:()=>void,received!:()=>void;const held=new Promise<void>(r=>release=r),started=new Promise<void>(r=>received=r);
  const h=await fixture(page,async()=>{received();await held;},true,true);
  try{
   await h.title.fill('Saved during restoration');await page.clock.runFor(900);await started;
   if(newerEdits)await h.title.fill('Newer edits during restoration');
   // Hold the guard's asynchronous source restoration while the real pop has
   // already happened. A save acknowledgement must not rewrite that entry.
   await page.evaluate(direction=>{
    const go=history.go.bind(history),fixture=window as any;fixture.correction=null;
    history.go=delta=>{fixture.correction=delta;};
    fixture.restoreGo=()=>{history.go=go;};fixture.releaseCorrection=()=>{fixture.restoreGo();go(fixture.correction);};
    if(direction==='back')history.back();else history.forward();
   },direction);
   await expect.poll(()=>page.evaluate(()=>(window as any).correction!==null)).toBe(true);
   const interceptedURL=page.url();expect(interceptedURL).toBe('http://127.0.0.1:3491/'+(direction==='back'?locale+'/studio/guides':'en/explore'));
   release();await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText(newerEdits?label('Earlier edits saved; newer changes pending.','較早修改已保存，新修改仍待保存。'):label('Draft saved.','草稿已保存。'));
   await expect(page).toHaveURL(interceptedURL);
   await page.evaluate(()=>(window as any).releaseCorrection());
   if(newerEdits){
    await expect(h.dialog).toBeVisible();await expect(page).toHaveURL(new RegExp('/'+locale+'/studio/guides/new$'));
    await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();
    await expect(h.title).toHaveValue('Newer edits during restoration');
    await page.clock.runFor(900);await expect(page).toHaveURL('http://127.0.0.1:3491/'+locale+'/studio/guides/'+h.draft().id+'/edit');
    await expect(h.title).toHaveValue('Newer edits during restoration');expect(h.commands).toHaveLength(2);
   }else{
    await expect(page.getByRole('heading',{name:'Guide list',exact:true})).toBeVisible();
    await expect(h.dialog).not.toBeVisible();await expect(page).toHaveURL(interceptedURL);expect(h.commands).toHaveLength(1);
   }
  }finally{release();await page.evaluate(()=>(window as any).restoreGo?.()).catch(()=>{});}
 });

 for(const caller of ['null','undefined'] as const)test(`${caller} history writes retain router and caller state (${locale})`,async({page})=>{
  await page.addInitScript(()=>{(window as any).skipFrameworkHistory=true;history.replaceState({__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:{fixture:'router-tree'}},'');});
  const h=await fixture(page,undefined,true);
  await page.evaluate(caller=>{
   history.replaceState({...history.state,__PRIVATE_NEXTJS_INTERNALS_TREE:{fixture:'latest-router-tree'},opaque:{retained:true}},'');
   history.replaceState({caller:'retained'},'');
   // Framework wrapping is disabled: the guard must preserve router and
   // caller state even when nullish data reaches its wrappers directly.
   const data=caller==='null'?null:undefined;
   history.replaceState(data,'');history.pushState(data,'',location.href+'#state-check');
  },caller);
  expect(await page.evaluate(()=>({marker:history.state.__NA,tree:history.state.__PRIVATE_NEXTJS_INTERNALS_TREE,opaque:history.state.opaque,caller:history.state.caller}))).toEqual({marker:true,tree:{fixture:'latest-router-tree'},opaque:{retained:true},caller:'retained'});
  await expect(h.title).toHaveValue('Saved authored title');
 });

 for(const method of ['pushState','replaceState'] as const)test(`application ${method} cannot clear reserved router metadata (${locale})`,async({page})=>{
  await page.addInitScript(()=>{(window as any).skipFrameworkHistory=true;history.replaceState({__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:{fixture:'current-router-tree'},opaque:{retained:true}},'');});
  const h=await fixture(page,undefined,true);
  const entries=await page.evaluate(method=>{
   const entries=[];
   for(const value of [null,undefined,false]){
    history[method]({__NA:value,__PRIVATE_NEXTJS_INTERNALS_TREE:value===false?{fixture:'stale-router-tree'}:value,caller:'retained'},'',location.href);
    entries.push({marker:history.state.__NA,tree:history.state.__PRIVATE_NEXTJS_INTERNALS_TREE,opaque:history.state.opaque,caller:history.state.caller});
   }
   return entries;
  },method);
  expect(entries).toEqual(Array.from({length:3},()=>({marker:true,tree:{fixture:'current-router-tree'},opaque:{retained:true},caller:'retained'})));
  await expect(h.title).toHaveValue('Saved authored title');
 });

 for(const target of ['unstamped','foreign','null','prehydration'] as const)for(const direction of ['back','forward'] as const){
  if(target==='prehydration'&&direction==='forward')continue;
  test(`dirty creator guards ${target} ${direction} entries (${locale})`,async({page})=>{
   await page.addInitScript(()=>Object.defineProperty(window,'navigation',{value:undefined,configurable:true}));
   const h=await fixture(page,undefined,false,false,target==='prehydration');
   const destination='/'+locale+'/studio/guides';
   if(target!=='prehydration'){
    await page.evaluate(({target,direction,destination})=>{
     const native=(window as any).nativeHistory,source=location.href;
     const data=target==='null'?null:{__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:{fixture:'target-tree'},...(target==='foreign'?{__kinnsoDraftPosition:{session:'previous-mount',index:10}}:{})};
     if(direction==='back'){
      native.replace(data,'',destination);history.pushState({...history.state},'',source);
     }else{
      native.push(data,'',destination);history.back();
     }
    },{target,direction,destination});
    await expect(page).toHaveURL(new RegExp('/'+locale+'/studio/guides/'+id+'/edit$'));
   }
   await h.title.fill('Keep unstamped edits');const source=page.url();
   const traverse=()=>page.evaluate(direction=>direction==='back'?history.back():history.forward(),direction);
   await traverse();await expect(h.dialog).toBeVisible();await expect(page).toHaveURL(source);
   await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();
   await expect(h.title).toHaveValue('Keep unstamped edits');expect(h.commands).toHaveLength(0);
   // The recovered source has the intercepted destination immediately behind it.
   await page.evaluate(()=>history.back());await expect(h.dialog).toBeVisible();
   await h.dialog.getByRole('button',{name:label('Save and leave','保存後離開'),exact:true}).click();
   await expect(page).toHaveURL(new RegExp(destination+'$'));await expect(page.getByTestId('creator-editor')).toHaveCount(0);
   expect(h.commands).toHaveLength(1);expect(h.draft().payload.title).toBe('Keep unstamped edits');
  });
 }

 test(`creator navigation keeps edits on cancel and explicitly discards only unsaved changes (${locale})`,async({page})=>{
  const h=await fixture(page);await h.title.fill('Unsaved authored title');await h.back();await expect(h.dialog).toBeVisible();
  await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();await expect(h.title).toHaveValue('Unsaved authored title');
  await h.back();await h.dialog.getByRole('button',{name:label('Discard unsaved edits','放棄未保存修改'),exact:true}).click();
  await expect(page.getByRole('heading',{name:'Guide list',exact:true})).toBeVisible();expect(h.draft().payload.title).toBe('Saved authored title');expect(h.commands).toHaveLength(0);
 });

 test(`creator navigation waits for acknowledgement and cancellation prevents a late redirect (${locale})`,async({page})=>{
  let release!:()=>void,received!:()=>void;const held=new Promise<void>(r=>release=r),started=new Promise<void>(r=>received=r);
  const h=await fixture(page,async()=>{received();await held;});
  try{
   await h.title.fill('Latest acknowledged title');await h.back();await h.dialog.getByRole('button',{name:label('Save and leave','保存後離開'),exact:true}).click();await started;
   await expect(h.dialog.getByRole('button',{name:label('Save and leave','保存後離開'),exact:true})).toBeDisabled();
   await expect(h.dialog.getByRole('button',{name:label('Discard unsaved edits','放棄未保存修改'),exact:true})).toBeDisabled();
   await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();release();
   await expect(page.getByTestId('creator-editor').getByRole('status')).toHaveText(label('Draft saved.','草稿已保存。'));await expect(h.title).toHaveValue('Latest acknowledged title');
   expect(new URL(page.url()).pathname).toContain('/edit');expect(h.draft().payload.title).toBe('Latest acknowledged title');
   await h.back();await expect(page.getByRole('heading',{name:'Guide list',exact:true})).toBeVisible();
  }finally{release();}
 });

 test(`creator navigation retains failed saves and retries the same command before leaving (${locale})`,async({page})=>{
  let first=true;const h=await fixture(page,async()=>{if(first){first=false;return{ok:false,code:'UNAVAILABLE',retryable:true}}});
  await h.title.fill('Retained after failure');await h.back();const save=h.dialog.getByRole('button',{name:label('Save and leave','保存後離開'),exact:true});await save.click();
  await expect(h.dialog.getByRole('status')).toContainText(label('Latest edits were not saved.','最新修改尚未保存'));await expect(h.title).toHaveValue('Retained after failure');
  await save.click();await expect(page.getByRole('heading',{name:'Guide list',exact:true})).toBeVisible();
  expect(h.commands).toHaveLength(2);expect(h.commands[1]).toEqual(h.commands[0]);expect(h.draft().payload.title).toBe('Retained after failure');
 });


 for(const fallback of [false,true])for(const direction of ['back','forward'] as const){
  test(`creator ${direction} retains edits on cancel and saves before traversal (${locale}, fallback=${fallback})`,async({page})=>{
   if(fallback)await page.addInitScript(()=>Object.defineProperty(window,'navigation',{value:undefined,configurable:true}));
   const h=await fixture(page,undefined,true);
   await page.evaluate(()=>history.replaceState({...history.state,fixture:{retained:true}},'',location.href));
   await h.title.fill('Keep through history');
   const traverse=()=>page.evaluate(direction=>direction==='back'?history.back():history.forward(),direction);
   const editorURL=page.url();
   await traverse();await expect(h.dialog).toBeVisible();await expect(page).toHaveURL(editorURL);
   await h.dialog.getByRole('button',{name:label('Continue editing','繼續編輯'),exact:true}).click();
   await expect(h.title).toHaveValue('Keep through history');expect(h.commands).toHaveLength(0);
   expect(await page.evaluate(()=>history.state.fixture)).toEqual({retained:true});
   await traverse();await expect(h.dialog).toBeVisible();
   await h.dialog.getByRole('button',{name:label('Save and leave','保存後離開'),exact:true}).click();
   await expect(page).toHaveURL(new RegExp(direction==='back'?'/'+locale+'/studio/guides$':'/en/explore$'));
   await expect(page.getByTestId('creator-editor')).toHaveCount(0);
   expect(h.commands).toHaveLength(1);expect(h.draft().payload.title).toBe('Keep through history');
  });
 }

 test(`native hash entries preserve the source of a multi-step leave (${locale})`,async({page})=>{
  const h=await fixture(page,undefined,true);await h.title.fill('Keep through hash history');
  await page.evaluate(()=>{location.hash='authored-notes';});await expect(page).toHaveURL(/#authored-notes$/);
  const source=page.url();await page.evaluate(()=>history.go(-2));await expect(h.dialog).toBeVisible();
  await expect(page).toHaveURL(source);await page.keyboard.press('Escape');await expect(h.title).toHaveValue('Keep through hash history');
  await page.evaluate(()=>history.back());await expect(page).not.toHaveURL(/#/);await expect(h.dialog).not.toBeVisible();
  await expect(h.title).toHaveValue('Keep through hash history');
  await page.evaluate(()=>history.forward());await expect(page).toHaveURL(source);await expect(h.dialog).not.toBeVisible();
  await expect(h.title).toHaveValue('Keep through hash history');
 });

 test(`programmatic navigation keeps the creator draft until explicit discard (${locale})`,async({page})=>{
  const h=await fixture(page);await h.title.fill('Keep through action');
  await page.getByRole('button',{name:'Leave through action',exact:true}).click();await expect(h.dialog).toBeVisible();
  await page.keyboard.press('Escape');await expect(h.title).toHaveValue('Keep through action');
  await page.getByRole('button',{name:'Leave through action',exact:true}).click();
  await h.dialog.getByRole('button',{name:label('Discard unsaved edits','放棄未保存修改'),exact:true}).click();
  await expect(page).toHaveURL(/\/en\/explore$/);expect(h.commands).toHaveLength(0);
 });


 test(`closing a dirty creator tab warns and cancellation retains its edits (${locale})`,async({page})=>{
  const h=await fixture(page);await h.title.fill('Retain on tab close');
  const warning=page.waitForEvent('dialog');await page.close({runBeforeUnload:true});
  const dialog=await warning;expect(dialog.type()).toBe('beforeunload');await dialog.dismiss();
  expect(page.isClosed()).toBe(false);await expect(h.title).toHaveValue('Retain on tab close');expect(h.commands).toHaveLength(0);
 });

 test(`cross-document Back warns before losing creator edits (${locale})`,async({page})=>{
  await page.goto('about:blank');const h=await fixture(page);await h.title.fill('Retain on document Back');
  const warning=page.waitForEvent('dialog');const back=page.goBack({timeout:1500}).catch(()=>{});
  const dialog=await warning;expect(dialog.type()).toBe('beforeunload');await dialog.dismiss();await back;
  await expect(h.title).toHaveValue('Retain on document Back');expect(h.commands).toHaveLength(0);
 });

 test(`a dirty creator draft has a native reload warning (${locale})`,async({page})=>{
  const h=await fixture(page);await h.title.fill('Keep this tab open');let kind='';
  page.once('dialog',async dialog=>{kind=dialog.type();await dialog.dismiss();});
  await page.reload({timeout:1500}).catch(()=>{});
  expect(kind).toBe('beforeunload');await expect(h.title).toHaveValue('Keep this tab open');expect(h.commands).toHaveLength(0);
 });
}

test('device draft dialog retains its existing copy when no creator kind is registered',async({page})=>{
 await page.route('**/*',route=>route.fulfill({contentType:route.request().isNavigationRequest()?'text/html':'text/javascript',body:route.request().isNavigationRequest()?'<div id="root"></div><script src="/fixture.js"></script>':bundle}));
 await page.goto('http://127.0.0.1:3491/en/g/device?device');await page.getByRole('link',{name:'Leave device editor'}).click();
 await expect(page.getByRole('dialog',{name:'Unsaved device draft',exact:true})).toBeVisible();await expect(page.getByText('Save before leaving, or discard only unsaved edits. The last saved device copy is kept.',{exact:true})).toBeVisible();
});

test('real device editor retains native cross-document Back protection',async({page})=>{
 await page.route('**/*',route=>route.fulfill({contentType:route.request().isNavigationRequest()?'text/html':'text/javascript',body:route.request().isNavigationRequest()?'<div id="root"></div><script src="/fixture.js"></script>':bundle}));
 await page.route('**/en/device-back-fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><h1>Owned prior document</h1>'}));
 await page.goto('http://127.0.0.1:3491/en/device-back-fixture');
 await page.goto('http://127.0.0.1:3491/en/g/device?guest');
 await page.getByRole('button',{name:'Plan as a device-only draft',exact:true}).click();
 await expect(page.getByTestId('guest-save-state')).toContainText('Device draft saved.');
 await page.getByRole('textbox',{name:'Draft private note',exact:true}).fill('Keep cross-document device note');
 let kind='';page.once('dialog',async dialog=>{kind=dialog.type();await dialog.dismiss();});
 await page.goBack({timeout:1500}).catch(()=>{});expect(kind).toBe('beforeunload');
 await expect(page.getByRole('textbox',{name:'Draft private note',exact:true})).toHaveValue('Keep cross-document device note');
 await page.getByRole('button',{name:'Save device draft',exact:true}).click();await expect(page.getByTestId('guest-save-state')).toContainText('Device draft saved.');
 await page.goBack();await expect(page.getByRole('heading',{name:'Owned prior document',exact:true})).toBeVisible();
 const notes=await page.evaluate(()=>new Promise<string[]>((resolve,reject)=>{const open=indexedDB.open('kinnso_guest_drafts_v1',1);open.onsuccess=()=>{const db=open.result,read=db.transaction('trips').objectStore('trips').getAll();read.onsuccess=()=>{resolve(read.result.map(row=>row.days[0].stops[0].travellerNote));db.close();};read.onerror=()=>reject(read.error);};open.onerror=()=>reject(open.error);}));
 expect(notes).toEqual(['Keep cross-document device note']);
});

test('registered device guards warn on reload without editor-specific listeners',async({page})=>{
 await page.route('**/*',route=>route.fulfill({contentType:route.request().isNavigationRequest()?'text/html':'text/javascript',body:route.request().isNavigationRequest()?'<div id="root"></div><script src="/fixture.js"></script>':bundle}));
 await page.goto('http://127.0.0.1:3491/en/g/device?device');
 // This guard registers in layout and has no editor-specific passive listener.
 await page.getByRole('link',{name:'Leave device editor'}).click();
 await page.getByRole('dialog').getByRole('button',{name:'Continue editing',exact:true}).click();
 let kind='';page.once('dialog',async dialog=>{kind=dialog.type();await dialog.dismiss();});
 await page.reload({timeout:1500}).catch(()=>{});expect(kind).toBe('beforeunload');
 await expect(page.getByRole('link',{name:'Leave device editor'})).toBeVisible();
});

test('early null history replacement preserves opaque router state',async({page})=>{
 await page.route('**/*',route=>route.fulfill({contentType:route.request().isNavigationRequest()?'text/html':'text/javascript',body:route.request().isNavigationRequest()?'<div id="root"></div><script src="/fixture.js"></script>':bundle}));
 await page.goto('http://127.0.0.1:3491/en/merchant?early-history');
 await expect.poll(()=>page.evaluate(()=>(window as any).earlyHistoryWritten)).toBe(true);
 expect(await page.evaluate(()=>({marker:history.state.__NA,tree:history.state.__PRIVATE_NEXTJS_INTERNALS_TREE}))).toEqual({marker:true,tree:{fixture:'router-state'}});
});


for(const locale of ['en','zh-HK'])test(`layout-phase null history replacement preserves the pre-existing router state (${locale})`,async({page})=>{
 await page.addInitScript(()=>history.replaceState({__NA:true,__PRIVATE_NEXTJS_INTERNALS_TREE:{fixture:'existing-router-tree'},opaque:{retained:true}},''));
 await page.route('**/*',route=>route.fulfill({contentType:route.request().isNavigationRequest()?'text/html':'text/javascript',body:route.request().isNavigationRequest()?'<div id="root"></div><script src="/fixture.js"></script>':bundle}));
 await page.goto('http://127.0.0.1:3491/'+locale+'/merchant?layout-history');
 await expect.poll(()=>page.evaluate(()=>(window as any).earlyLayoutHistoryWritten)).toBe(true);
 expect(await page.evaluate(()=>({marker:history.state.__NA,tree:history.state.__PRIVATE_NEXTJS_INTERNALS_TREE,opaque:history.state.opaque}))).toEqual({marker:true,tree:{fixture:'existing-router-tree'},opaque:{retained:true}});
 expect(await page.evaluate(()=>Number.isInteger(history.state.__kinnsoDraftPosition?.index))).toBe(true);
 const source=page.url(),documentId=await page.evaluate(()=>{
  const fixture=window as any;fixture.layoutHistoryDocument=crypto.randomUUID();
  history.pushState(null,'','/en/explore');dispatchEvent(new PopStateEvent('popstate',{state:history.state}));
  return fixture.layoutHistoryDocument;
 });
 await page.goBack();await expect(page).toHaveURL(source);
 expect(await page.evaluate(()=>(window as any).layoutHistoryDocument)).toBe(documentId);
});

// Offline Places coverage uses the same real editor, history and save transport as the navigation tests.
const towerId='22222222-2222-4222-8222-222222222222';
const museumId='33333333-3333-4333-8333-333333333333';
const walkStopId='44444444-4444-4444-8444-444444444444';
const authoredStop={walkStopId,title:'My own heading',description:'Take the shaded path.',placeId:null,startMinuteOfDay:615,durationMinutes:45};
async function placesEditor(page:import('@playwright/test').Page,locale:string,routePath:string,overrides={}) {
 const tower={id:towerId,slug:'q243',title:locale==='en'?'Eiffel Tower':'艾菲爾鐵塔',originalName:'Tour Eiffel',city:locale==='en'?'Paris':'巴黎',country:'France',countryCode:'FR',region:'europe',category:'landmark',lat:48.86,lng:2.29,timezone:'Europe/Paris',language:'fr',sourceUrl:'https://www.wikidata.org/wiki/Q243',url:'/places/q243'};
 const museum={...tower,id:museumId,slug:'q19675',title:'Louvre',category:'museum',sourceUrl:'https://www.wikidata.org/wiki/Q19675'};
 const payload={title:'A weekend',city:'Paris',summary:'My route',content:{days:[{offset:2,title:'Saturday',stops:[authoredStop,{...authoredStop,walkStopId:crypto.randomUUID(),title:'Picnic'}]}]}};
 let draft={id,revision:1,walkSupport:'available',publishedVersion:0,sourceChanged:false,status:'draft',payload,...overrides};
 const writes:any[]=[],reads:URLSearchParams[]=[];
 await page.route('**/*',async route=>{
  const request=route.request(),{pathname,searchParams}=new URL(request.url());
  if(request.isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><style>'+pickerCss+'</style><div class="k-app" id="root" data-actor="'+id+'"></div><script src="/fixture.js"></script>'});
  if(pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:bundle});
  if(pathname==='/api/places'){
   reads.push(searchParams);
   const filter=searchParams.get('id')||searchParams.get('ids');
   const items=filter?[tower,museum].filter(p=>filter.split(',').includes(p.id)):searchParams.get('q')==='Louvre'?[museum]:[tower];
   return route.fulfill({json:{status:'ready',items,total:items.length,page:1,hasMore:false}});
  }
  if(pathname==='/api/creator/guides')return route.fulfill({json:{ok:true,data:{walkSupport:'available'}}});
  if(pathname==='/api/creator/destinations')return route.fulfill({json:{ok:true,data:{destinations:[]}}});
  if(pathname.endsWith('/publish')){
   writes.push(request.postDataJSON());
   draft={...draft,status:'published',publishedVersion:1,revision:draft.revision+1};
   return route.fulfill({json:{ok:true,data:{draft}}});
  }
  if(pathname.startsWith('/api/creator/guides/')){
   if(request.method()==='PUT'){
    const body=request.postDataJSON();writes.push(body);
    draft={...draft,id:pathname.split('/').at(-1)!,revision:draft.revision+1,payload:body.payload};
   }
   return route.fulfill({json:{ok:true,data:draft}});
  }
  return route.abort();
 });
 await page.goto('http://127.0.0.1:3491/'+locale+'/studio/guides/'+routePath);
 await expect(page.getByTestId('editor-stop').first()).toBeVisible();
 return {reads,writes,tower,stops:page.getByTestId('editor-stop'),draft:()=>draft};
}

for(const locale of ['en','zh-HK']){
 test('Places suggestion needs a choice before autosave and resolves on reload ('+locale+')',async({page})=>{
  await page.setViewportSize({width:360,height:800});
  const h=await placesEditor(page,locale,'new?place='+towerId);
  const choice=page.getByTestId('world-stop-choose');
  await expect(choice).toContainText(h.tower.title);
  expect(h.reads.some(q=>q.get('locale')===locale&&q.get('id')===towerId)).toBe(true);
  await page.waitForTimeout(1050);
  expect(h.writes).toHaveLength(0);
  await expect(h.stops.locator('input').first()).toHaveValue('');
  await choice.click();
  await expect(page).toHaveURL(/\/edit$/);
  expect(h.writes[0].payload.content.days[0].stops[0]).toMatchObject({placeId:towerId,title:h.tower.title});
  expect(h.writes[0].payload.city).toBe('');
  await page.reload();
  await expect(page.getByTestId('world-stop-linked')).toContainText(h.tower.city);
  await expect(page.getByTestId('world-stop-linked').getByRole('link')).toHaveAttribute('href',h.tower.sourceUrl);
  expect(h.reads.some(q=>q.get('ids')===towerId)).toBe(true);
 });
}

test('manual retry still saves an unchanged draft with unverified walk support',async({page})=>{
 const h=await placesEditor(page,'en',id+'/edit',{walkSupport:'unavailable'});
 await expect(page.getByText(/Retry saving before leaving/)).toBeVisible();
 await page.getByRole('button',{name:'Save draft',exact:true}).click();
 await expect.poll(()=>h.writes.length).toBe(1);
 expect(h.writes[0].expectedRevision).toBe(1);
});

test('Places search, change, undo, reorder, publish and detach retain writing and identity',async({page})=>{
 const h=await placesEditor(page,'en',id+'/edit?place='+museumId);
 expect(h.reads).toHaveLength(0);
 const stop=h.stops.first();
 await stop.getByRole('button',{name:'Add from Places'}).click();
 await stop.getByTestId('world-stop-search').fill('Paris');
 await stop.getByTestId('world-stop-choose').click();
 expect(h.reads.map(q=>Object.fromEntries(q))).toContainEqual({locale:'en',q:'Paris',page:'1',limit:'12'});
 await stop.getByTestId('world-stop-toggle').click();
 await stop.getByTestId('world-stop-search').fill('Louvre');
 await stop.getByTestId('world-stop-choose').filter({hasText:'Louvre'}).click();
 await stop.getByTestId('world-stop-detach').click();
 await page.getByRole('button',{name:'Undo place change'}).click();
 await stop.getByRole('button',{name:'Move stop down'}).click();
 await expect.poll(()=>h.draft().payload.content.days[0].stops[1].placeId).toBe(museumId);
 expect(h.draft().payload.content.days[0]).toMatchObject({offset:2,title:'Saturday',stops:[{title:'Picnic',placeId:null},{...authoredStop,placeId:museumId}]});
 await page.getByRole('button',{name:'Publish structured version'}).click();
 await expect(page.getByRole('region',{name:'Guide preview'})).toContainText('Louvre');
 await expect(page.locator('body')).not.toContainText(museumId);
 await page.getByLabel(/I reviewed this content/).check();
 await page.getByRole('button',{name:'Confirm publication now'}).click();
 await expect.poll(()=>h.draft().status).toBe('published');
 await page.route('**/api/places?*',r=>r.fulfill({json:{status:'unavailable'}}));
 await page.reload();
 await expect(page.getByTestId('world-stop-linked')).toContainText(/unavailable/i);
 await expect(page.locator('body')).not.toContainText(museumId);
 const count=h.writes.length;
 await page.unroute('**/api/places?*');
 await page.getByTestId('world-stop-linked').getByRole('button',{name:'Retry'}).click();
 await expect(page.getByTestId('world-stop-linked')).toContainText('Louvre');
 expect(h.writes.length).toBe(count);
 await page.getByTestId('world-stop-detach').click();
 await expect.poll(()=>h.draft().payload.content.days[0].stops[1].placeId).toBeNull();
 expect(h.draft().payload.content.days[0].stops[1]).toEqual(authoredStop);
});

test('Places rejects extra query parameters, unrelated suggestions and unsafe links',async({page})=>{
 const h=await placesEditor(page,'en','new?place='+towerId+'&place='+museumId);
 await expect(page.getByTestId('world-stop-toggle')).toHaveAttribute('aria-expanded','false');
 expect(h.reads).toHaveLength(0);
 await page.route('**/api/places?*',r=>r.fulfill({json:{status:'ready',items:[{...h.tower,id:museumId}],page:1,total:1,hasMore:false}}));
 await page.goto('http://127.0.0.1:3491/en/studio/guides/new?place='+towerId);
 await expect(page.getByTestId('world-stop-results')).toContainText(/unavailable/i);
 await expect(page.getByTestId('world-stop-choose')).toHaveCount(0);
 await page.route('**/api/places?*',r=>r.fulfill({json:{status:'ready',items:[{...h.tower,sourceUrl:'javascript:alert(1)'}],page:1,total:1,hasMore:false}}));
 await page.getByTestId('world-stop-results').getByRole('button',{name:'Retry'}).click();
 await expect(page.getByTestId('world-stop-results')).toContainText(/unavailable/i);
 await expect(page.locator('a[href^="javascript:"]')).toHaveCount(0);
 expect(h.writes).toHaveLength(0);
});

for(const guard of [{studio:{artifactId:id,restricted:false}},{studio:{artifactId:id,restricted:true}},{sourceChanged:true}]){
 test('Places cannot edit a guarded guide '+JSON.stringify(guard),async({page})=>{
  const h=await placesEditor(page,'en',id+'/edit?place='+towerId,guard);
  await expect(page.getByTestId('world-stop-toggle')).toHaveCount(0);
  expect(h.reads).toHaveLength(0);
 });
}

test('Places stays read-only on a bound stop without exposing its ID or waiting for the directory',async({page})=>{
 const bound={...authoredStop,studioBlockId:id,placeId:towerId};
 const payload={title:'Bound guide',city:'Paris',summary:'Route',content:{days:[{offset:0,title:'Day',stops:[bound]}]}};
 const h=await placesEditor(page,'en',id+'/edit',{payload});
 await expect(h.stops.getByTestId('world-stop-linked')).toContainText(/unavailable/i);
 await expect(h.stops.getByTestId('world-stop-toggle')).toHaveCount(0);
 await expect(h.stops).not.toContainText(towerId);
 expect(h.reads).toHaveLength(0);
});

test('Places explicit title replacement survives save and leave before autosave',async({page})=>{
 const h=await placesEditor(page,'en',id+'/edit');
 const stop=h.stops.first();
 await stop.getByTestId('world-stop-toggle').click();
 await expect(stop.getByTestId('world-stop-search')).toBeFocused();
 await stop.getByLabel('Replace my stop title with the place name').check();
 await expect(stop.getByTestId('world-stop-choose')).toBeVisible();
 await page.clock.install({time:new Date('2026-10-01T00:00:00Z')});
 await page.clock.pauseAt(new Date('2026-10-01T00:00:01Z'));
 await stop.getByTestId('world-stop-choose').click();
 await page.getByRole('link',{name:'Back to guides'}).click();
 await page.getByRole('dialog',{name:'Unsaved guide draft'}).getByRole('button',{name:'Save and leave'}).click();
 await expect(page).toHaveURL(/\/studio\/guides$/);
 expect(h.draft().payload.content.days[0].stops[0]).toEqual({...authoredStop,title:h.tower.title,placeId:towerId});
});

test('Places batches saved links, handles partial results and shares them with the preview',async({page})=>{
 const stops=Array.from({length:41},(_,i)=>({...authoredStop,walkStopId:crypto.randomUUID(),placeId:i===0?towerId:crypto.randomUUID()}));
 const payload={title:'Long guide',city:'Paris',summary:'Route',content:{days:[{offset:0,title:'Day',stops}]}};
 const h=await placesEditor(page,'en',id+'/edit',{payload});
 await expect(h.stops.first().getByTestId('world-stop-linked')).toContainText('Eiffel Tower');
 await expect(h.stops.last().getByTestId('world-stop-linked')).toContainText(/unavailable/i);
 await page.getByRole('button',{name:'Preview',exact:true}).click();
 await expect(page.getByRole('region',{name:'Guide preview'})).toContainText('Eiffel Tower');
 const batches=h.reads.map(q=>q.get('ids')!.split(','));
 expect(batches.every(batch=>batch.length<=40)).toBe(true);
 expect(new Set(batches.flat())).toEqual(new Set(stops.map(stop=>stop.placeId)));
 expect(h.writes).toHaveLength(0);
});
