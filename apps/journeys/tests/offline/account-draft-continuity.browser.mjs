import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium, expect} from '@playwright/test';

// Use real React hydration, IndexedDB and BroadcastChannel in two isolated tabs.
// No HTTP server or credentials. Only Next routing and the sign-out action are replaced.
let browser, bundle;
const origin = 'http://127.0.0.1:45771';
const guestOrigin = 'http://127.0.0.1:45772';

before(async () => {
  const result = await build({
    stdin: {resolveDir:fileURLToPath(new URL('../..', import.meta.url)), loader:'tsx', contents:`
      import {renderToString} from 'react-dom/server.browser';
      import {hydrateRoot} from 'react-dom/client';
      import {AppContext} from './app/travel/ui';
      import {GuestPlanner} from './app/travel/GuestPlanner';
      import {AccountSignOut} from './app/travel/AccountSignOut';
      import {DataRights} from './app/travel/DataRights';
      import {useState} from 'react';
      import * as cache from './lib/trips/local-drafts';
      import {readGuestTrips} from './lib/trips/guest-drafts';
      window.cache=cache;
      window.readGuestTrips=readGuestTrips;
      window.events=[];
      cache.subscribeAccountInvalidation(owner=>window.events.push(owner));
      window.attempts=0;
      window.signOut=()=>new Promise((resolve,reject)=>{
        window.attempts++;
        window.finish=outcome=>outcome==='lost'?reject(Error('lost')):resolve({ok:outcome});
      });
      const locale=location.pathname.split('/')[1];
      const app={locale,t:(en,zh)=>locale==='zh-HK'?zh:en,href:path=>'/'+locale+(path?'/'+path:'')};
      const guide={id:'owned-guide',version:2,title:'Fixture',days:[{offset:0,title:'Day',stops:[
        {title:'Stop',startMinuteOfDay:null,durationMinutes:null}
      ]}]};
      function Privacy(){
        const [actor,setActor]=useState({id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',roles:['traveller','creator']});
        window.replaceAccount=setActor;
        return <DataRights key={actor?.id??'guest'} actor={actor}/>;
      }
      const component=<AppContext.Provider value={app}>
        {location.pathname.endsWith('/account/data')?<Privacy/>:location.pathname.endsWith('/guide')?<GuestPlanner guide={guide}/>:<AccountSignOut label={app.t('Sign out','登出')}/>}
      </AppContext.Provider>;
      const root=document.getElementById('root');
      root.innerHTML=renderToString(component);
      window.hydrate=()=>{hydrateRoot(root,component,{onRecoverableError:error=>{throw error}})};
    `},
    write:false, bundle:true, jsx:'automatic', loader:{'.module.css':'empty'}, define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'local-only',setup(b){
      b.onResolve({filter:/^(next\/(navigation|link)|.*\/sign-in\/actions)$/}, args=>({path:args.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:
        path==='next/link'?"export default 'a'":path==='next/navigation'?
          'export const usePathname=()=>location.pathname,useRouter=()=>({})':
          'export const signOut=()=>window.signOut()'}));
    }}],
  });
  bundle=result.outputFiles[0].text;
  browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close()});

async function fixture(t) {
  const context=await browser.newContext();
  const errors=[];
  context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
  await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(![origin,guestOrigin].includes(url.origin))return route.abort();
    if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:bundle});
    if(route.request().isNavigationRequest())return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div><script src="/fixture.js"></script>'});
    return route.abort();
  });
  t.after(async()=>{await context.close();assert.deepEqual(errors,[])});
  const page=await context.newPage();
  page.setDefaultTimeout(4000);
  return page;
}
const button=(page,name)=>page.getByRole('button',{name,exact:true});
async function hydrate(page,url){
  await page.goto(url);
  await page.evaluate(()=>window.hydrate());
}

for(const locale of ['en','zh-HK'])test(locale+' guide actions wait for hydration, then accept the first note and restore only on this origin',async t=>{
  const page=await fixture(t),label=(en,zh)=>locale==='en'?en:zh;
  const path='/'+locale+'/guide',plan=button(page,label('Plan as a device-only draft','以裝置草稿規劃'));
  const find=button(page,label('Find saved device drafts','尋找已保存的裝置草稿'));
  await page.goto(origin+path);
  assert.equal(await plan.isDisabled(),true,'SSR must not offer an inert first click');
  assert.equal(await find.isDisabled(),true);
  await page.evaluate(()=>window.hydrate());
  await plan.click();
  const note=page.getByLabel(label('Draft private note','草稿私人筆記'));
  await note.fill('My first note · 早上');
  const status=page.getByTestId('guest-save-state');
  await expect(status).toContainText(label('not saved yet','尚未保存'));
  await button(page,label('Save device draft','保存裝置草稿')).click();
  await expect(status).toContainText(label('Device draft saved','裝置草稿已保存'));
  const rows=await page.evaluate(()=>window.readGuestTrips());
  assert.equal(rows.length,1);
  assert.equal(rows[0].days[0].stops[0].travellerNote,'My first note · 早上');
  await hydrate(page,guestOrigin+path);
  await find.click();
  await expect(status).toContainText(label('No saved device drafts','沒有可恢復'));
  await hydrate(page,origin+path);
  await expect(note).toHaveCount(0);
  await find.click();
  await page.locator('[data-draft-id="'+rows[0].id+'"]').click();
  await expect(note).toHaveValue('My first note · 早上');
  await expect(page.getByRole('link')).toHaveAttribute('href','/'+locale+'/sign-in?next='+encodeURIComponent('/'+locale+'/trips'));
});

test('pending trip and booking edits survive cancellation, rejected and lost sign-out, then clear across tabs on success',async t=>{
  const page=await fixture(t);
  await hydrate(page,origin+'/en/me');
  const witness=await page.context().newPage();
  await witness.goto(origin+'/en/witness');
  await page.evaluate(async()=>{
    const db=window.cache;
    await db.synchronizeAccountCache('A');
    await db.saveLocalSnapshot('A',{id:'trip',title:'Private trip'});
    await db.saveLocalDraft('A','trip',1,{type:'patchTrip',patch:{title:'Private edit'}},crypto.randomUUID());
    await db.saveLocalWorkspaceRecovery('A','booking-request:guide',{
      version:1,draft:{note:'Private note'},pending:{id:crypto.randomUUID(),command:{message:'Private note'}}
    });
  });
  const read=()=>witness.evaluate(async()=>[
    await window.cache.readLocalSnapshot('A','trip'),
    await window.cache.readLocalDraft('A','trip'),
    await window.cache.readLocalWorkspaceRecovery('A','booking-request:guide'),
  ]);
  const initial=await read();
  assert.ok(initial.every(Boolean));
  const signOut=button(page,'Sign out'),dialog=page.getByRole('dialog');
  await signOut.click();
  await expect(dialog).toBeVisible({timeout:1500});
  await expect(dialog).not.toContainText('Private');
  await button(page,'Stay signed in').click();
  await expect(signOut).toBeFocused();
  assert.equal(await page.evaluate(()=>window.attempts),0);
  assert.deepEqual(await read(),initial);
  for(const outcome of [false,'lost',true]){
    await signOut.click();
    await button(page,'Discard local edits and sign out').click();
    await page.waitForFunction(()=>!!window.finish);
    assert.deepEqual(await read(),initial);
    assert.deepEqual(await witness.evaluate(()=>window.events),[]);
    await page.evaluate(value=>{window.finish(value);window.finish=null},outcome);
    if(outcome!==true){
      await expect(page.getByRole('status')).toContainText('not confirmed');
      await expect(signOut).toBeEnabled();
      assert.deepEqual(await read(),initial);
    }
  }
  await page.waitForURL(origin+'/en');
  await expect.poll(()=>witness.evaluate(()=>window.events.filter(value=>value===null).length)).toBeGreaterThanOrEqual(2);
  assert.deepEqual(await read(),[null,null,null]);
  // A missing identity alone would hide rows from the read helpers. Check actual erasure.
  const remaining=await witness.evaluate(()=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('kinnso_account_cache_v1');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,names=['identity','snapshots','drafts','recoveries'];
      const tx=db.transaction(names),counts=names.map(name=>tx.objectStore(name).count());
      tx.oncomplete=()=>{db.close();resolve(counts.map(count=>count.result))};
      tx.onabort=()=>{db.close();reject(tx.error)};
    };
  }));
  assert.deepEqual(remaining,[0,0,0,0]);
  await witness.evaluate(()=>window.cache.synchronizeAccountCache('B'));
  assert.deepEqual(await read(),[null,null,null]);
});

test('snapshot-only sign-out has no warning and a late completion cannot erase a new owner’s edits',async t=>{
  const page=await fixture(t);
  await hydrate(page,origin+'/en/me');
  await page.evaluate(async()=>{
    await window.cache.synchronizeAccountCache('A');
    await window.cache.saveLocalSnapshot('A',{id:'trip',title:'Private'});
  });
  await button(page,'Sign out').click();
  await page.waitForFunction(()=>!!window.finish);
  assert.ok(await page.evaluate(()=>window.cache.readLocalSnapshot('A','trip')));
  await page.evaluate(async()=>{
    await window.cache.synchronizeAccountCache('B');
    await window.cache.saveLocalDraft('B','trip',1,{type:'patchTrip',patch:{title:'New owner'}},crypto.randomUUID());
    window.finish(true);
  });
  await page.waitForURL(origin+'/en');
  assert.equal(await page.evaluate(async()=>(await window.cache.readLocalDraft('B','trip'))?.command.patch.title),'New owner');
});

test('a pending creation is private, a changed owner cancels confirmation and a saved guest copy survives logout',async t=>{
  const page=await fixture(t);
  await hydrate(page,origin+'/en/guide');
  await button(page,'Plan as a device-only draft').click();
  await expect(page.getByTestId('guest-save-state')).toContainText('Device draft saved');
  const before=await page.evaluate(()=>window.readGuestTrips());
  await hydrate(page,origin+'/en/me');
  await page.evaluate(async()=>{
    const db=window.cache;
    await db.synchronizeAccountCache('A');
    await db.savePendingCreation('A',{requestId:crypto.randomUUID(),guideId:null,version:null,flowId:null,tripId:null},
      {title:'Hidden creation',timezone:'UTC',startDate:null});
  });
  const signOut=button(page,'Sign out'),discard=button(page,'Discard local edits and sign out');
  await signOut.click();
  await expect(discard).toBeVisible();
  await expect(page.getByRole('dialog')).not.toContainText('Hidden creation');
  await page.evaluate(async()=>{
    await window.cache.synchronizeAccountCache('B');
    await window.cache.saveLocalDraft('B','trip',2,{type:'patchTrip',patch:{title:'Owned by B'}},crypto.randomUUID());
  });
  await discard.click();
  await expect(page.getByRole('status')).toContainText('Account changed');
  assert.equal(await page.evaluate(()=>window.attempts),0);
  assert.ok(await page.evaluate(()=>window.cache.readLocalDraft('B','trip')));
  assert.equal(await page.evaluate(()=>window.cache.readPendingCreation('A',null)),null);
  await signOut.click();
  await discard.click();
  await page.waitForFunction(()=>!!window.finish);
  await page.evaluate(()=>window.finish(true));
  await page.waitForURL(origin+'/en');
  assert.deepEqual(await page.evaluate(()=>window.readGuestTrips()),before);
});

test('a blocked broadcast channel cannot interrupt cleanup or leave other tabs uninformed',async t=>{
  const page=await fixture(t);
  await hydrate(page,origin+'/en/me');
  const witness=await page.context().newPage();
  await witness.goto(origin+'/en/witness');
  await page.evaluate(async()=>{
    await window.cache.synchronizeAccountCache('A');
    await window.cache.saveLocalSnapshot('A',{id:'trip',title:'Private'});
    window.BroadcastChannel=class {constructor(){throw Error('blocked')}};
  });
  await button(page,'Sign out').click();
  await page.waitForFunction(()=>!!window.finish);
  await page.evaluate(()=>window.finish(true));
  await page.waitForURL(origin+'/en');
  assert.equal(await witness.evaluate(()=>window.cache.readLocalSnapshot('A','trip')),null);
  await expect.poll(()=>witness.evaluate(()=>window.events.includes(null))).toBe(true);
});

test('a storage failure after server confirmation still invalidates both tabs and sends the user to cleanup instructions',async t=>{
  const page=await fixture(t);
  await hydrate(page,origin+'/en/me');
  const witness=await page.context().newPage();
  await witness.goto(origin+'/en/witness');
  await page.evaluate(async()=>{
    await window.cache.synchronizeAccountCache('A');
    await window.cache.saveLocalWorkspaceRecovery('A','booking-request:guide',{
      version:1,draft:{note:'A local booking edit'},pending:null
    });
  });
  await button(page,'Sign out').click();
  await button(page,'Discard local edits and sign out').click();
  await page.waitForFunction(()=>!!window.finish);
  await page.evaluate(()=>{
    indexedDB.open=()=>{throw Error('storage unavailable')};
    window.finish(true);
  });
  await page.waitForURL(origin+'/en/sign-in?notice=cleanup-failed');
  await expect.poll(()=>witness.evaluate(()=>window.events.includes(null))).toBe(true);
  assert.equal(await witness.evaluate(()=>window.cache.readLocalWorkspaceRecovery('B','booking-request:guide')),null);
});

test('unreadable storage requires confirmation and failed cleanup retains the localized warning route',async t=>{
  const page=await fixture(t);
  await hydrate(page,origin+'/zh-HK/me');
  await page.evaluate(()=>{indexedDB.open=()=>{throw Error('storage unavailable')}});
  await button(page,'登出').click();
  await expect(page.getByRole('dialog')).toContainText('未能檢查',{timeout:1500});
  await button(page,'仍要登出').click();
  await page.waitForFunction(()=>!!window.finish);
  await page.evaluate(()=>window.finish(true));
  await page.waitForURL(origin+'/zh-HK/sign-in?notice=cleanup-failed');
});

const account={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',roles:['traveller','creator']};
const privacyData={version:1,guides:[{id:'owned',slug:'my-walk',city:'Hong Kong',summary:'Owned description',coverUrl:'',publishedAt:null}],
  spaces:[],drafts:[],attestations:[],privacyRequests:[]};

async function privacyPage(t){
  const page=await fixture(t);
  const state={actor:account,requests:[],status:200};
  await page.route('**/api/**',async route=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    state.requests.push({path,method:request.method(),actor:request.headers()['x-kinnso-intent-actor']});
    if(path==='/api/session')return route.fulfill({json:{ok:true,data:state.actor}});
    if(path==='/api/privacy/requests'){
      if(request.method()==='POST')return route.fulfill({status:201,json:{ok:true,data:{}}});
      return route.fulfill({json:{ok:true,data:{items:[{id:'ticket',scope:'account',kind:'access',status:'received',
        note:'Account A private request',createdAt:'2026-10-01T00:00:00Z'}]}}});
    }
    if(path==='/api/privacy/data')return route.fulfill({status:state.status,json:state.status>=200&&state.status<300?
      {ok:true,data:privacyData}:{ok:false,code:'INVALID'}});
    return route.abort();
  });
  await hydrate(page,origin+'/en/account/data');
  const history=page.getByTestId('data-rights-history'),download=page.getByTestId('data-rights-export-button');
  await expect(history).toContainText('Account A private request');
  return{page,state,history,download};
}

test('privacy download uses the intended account and preserves the authorized JSON file',async t=>{
  const {page,state,download}=await privacyPage(t);
  const pending=page.waitForEvent('download');
  await download.click();
  const file=await pending;
  const parts=[];
  for await(const chunk of await file.createReadStream())parts.push(chunk);
  assert.deepEqual(JSON.parse(Buffer.concat(parts).toString()),privacyData);
  assert.match(file.suggestedFilename(),/^kinnso-export-\d{4}-\d{2}-\d{2}\.json$/);
  await page.getByTestId('data-rights-note').fill('Owner access request');
  await page.getByTestId('data-rights-submit').click();
  await expect(page.getByTestId('data-rights-message')).toContainText('Request recorded');
  await page.getByTestId('data-rights-delete-start').click();
  await page.getByTestId('data-rights-delete-confirm-button').click();
  await expect(page.getByTestId('data-rights-message')).toContainText('deletion completed');
  for(const request of state.requests.filter(r=>r.path.startsWith('/api/privacy/')))assert.equal(request.actor,account.id);
  assert.equal(state.requests.filter(r=>r.method==='POST').length,2);
});

for(const scenario of ['sign-out','role revoked','tab hidden','component replaced']){
  test('no private history or late file on '+scenario,async t=>{
    const {page,state,history,download}=await privacyPage(t);
    await page.getByTestId('data-rights-note').fill('Unsaved private request');
    await page.evaluate(()=>{
      // Delay the body even after fetch resolves, including when abort arrives late.
      const original=window.fetch;
      window.fileClicks=0;
      document.addEventListener('click',event=>{if(event.target.download)window.fileClicks++},true);
      window.fetch=async(...args)=>{
        const response=await original(...args);
        if(args[0]==='/api/privacy/data'){
          const body=await response.json();
          response.json=()=>new Promise(resolve=>{window.releaseFile=()=>resolve(body)});
        }
        return response;
      };
    });
    await download.click();
    await page.waitForFunction(()=>!!window.releaseFile);
    if(scenario==='sign-out')await page.evaluate(()=>window.cache.invalidateAccountViews(null));
    if(scenario==='component replaced')await page.evaluate(()=>window.replaceAccount(null));
    if(scenario==='role revoked')state.actor={...account,roles:['traveller']};
    if(scenario==='tab hidden'){
      await page.evaluate(()=>{
        Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await expect(history).toHaveCount(0,{timeout:1500});
      state.actor={id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',roles:['traveller']};
      await page.evaluate(()=>{delete document.visibilityState;document.dispatchEvent(new Event('visibilitychange'))});
    }
    await page.evaluate(()=>window.releaseFile());
    await expect(history).toHaveCount(0,{timeout:1500});
    await expect(page.getByTestId('data-rights-note')).toHaveCount(0);
    await expect(page.getByRole('link',{name:'Sign in',exact:true})).toBeVisible();
    assert.equal(await page.evaluate(()=>window.fileClicks),0);
  });
}

test('an unconfirmed deletion response cannot claim that Spaces chats were deleted',async t=>{
  const {page,state}=await privacyPage(t);
  state.status=202;
  await page.getByTestId('data-rights-delete-start').click();
  await page.getByTestId('data-rights-delete-confirm-button').click();
  await expect(page.getByTestId('data-rights-error')).toContainText('could not be completed',{timeout:1500});
  await expect(page.getByTestId('data-rights-delete-confirm')).toBeVisible();
});

test('an oversized export offers request help instead of downloading a partial response',async t=>{
  const {page,state,download}=await privacyPage(t);
  state.status=413;
  await download.click();
  await expect(page.getByTestId('data-rights-error')).toContainText('Export help',{timeout:1500});
  await expect(download).toBeEnabled();
});
