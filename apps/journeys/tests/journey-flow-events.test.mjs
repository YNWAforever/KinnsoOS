import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mount} from './helpers/guide-workspace-harness.mjs';
import {createWebLocks} from './helpers/web-locks.mjs';
import {analyticsConsentDecisionKey,analyticsConsentVersionKey} from '../lib/telemetry/events.ts';
import {accountGenerationKey,accountInvalidationChannel,journeyFenceFailureSignal,journeyTrackingKeys} from '../lib/journey-flow/consent.ts';
import {actor,context,tripId,guideId,requestId} from './helpers/journey-api.mjs';

const bundle = await build({stdin:{contents:`
  export * from './lib/journey-flow/client';
  export {invalidateAccountViews} from './lib/trips/local-drafts';
  export {request} from './lib/trips/repository';`,resolveDir:process.cwd()},
  bundle:true,write:false,format:'cjs',platform:'browser'});
const day=86400000;
const header='X-Kinnso-Journey-Flow';

function broadcastBus(){
  const channels=[],pending=[],messages=[];
  class Channel{
    constructor(name){this.name=name;this.onmessage=null;channels.push(this);}
    postMessage(data){
      const cloned=JSON.parse(JSON.stringify(data));
      messages.push(cloned);
      pending.push(()=>{
        for(const peer of [...channels])if(peer!==this&&peer.name===this.name)peer.onmessage?.({data:cloned});
      });
    }
    close(){const index=channels.indexOf(this);if(index>=0)channels.splice(index,1);}
  }
  return {Channel,pending,messages,deliver(){while(pending.length)pending.shift()();}};
}

async function browser({consented=true,shared,broadcast,generation:initialGeneration}={}){
  const clock={now:Date.parse('2026-12-12T15:59:59Z')};
  const storage=shared??new Map();
  if(initialGeneration!==undefined)storage.set(accountGenerationKey,initialGeneration);
  const localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
  const navigator={locks:{request:async (_, ...args)=>args.at(-1)({})}};
  const calls=[];
  const fetch=async (url,init)=>{calls.push({url,...init,body:init.body && JSON.parse(init.body)});return Response.json({ok:true})};
  const module={exports:{}};
  const BrowserDate=class extends Date{static now(){return clock.now}};
  const listeners=new Map();
  const window={localStorage,location:{hash:''},BroadcastChannel:broadcast,
    addEventListener(type,listener){const list=listeners.get(type);if(list)list.push(listener);else listeners.set(type,[listener]);},
    removeEventListener(type,listener){const list=listeners.get(type);if(list)listeners.set(type,list.filter(item=>item!==listener));},
    dispatchEvent(event){for(const listener of [...(listeners.get(event.type)??[])])listener(event);return true;}
  };
  const emitStorage=(key,newValue)=>{for(const listener of [...(listeners.get('storage')??[])])listener({key,newValue});};
  new Function('module','exports','localStorage','navigator','fetch','window','Date','BroadcastChannel',bundle.outputFiles[0].text)(
    module,module.exports,localStorage,navigator,fetch,window,BrowserDate,broadcast);
  const api=module.exports;
  async function grantAndPlan(){
    storage.set(analyticsConsentDecisionKey,'accepted');
    storage.set(analyticsConsentVersionKey,'v2:'+(clock.now+7*day));
    await api.startJourneyFlow(context,'google');
    await api.recordPlannerOpened(context);
    const id=calls[0].body.flowId;
    calls.length=0;
    return id;
  }
  const id=consented ? await grantAndPlan() : null;
  const openGuide=(trip,guide)=>window.location.hash=api.recordMatchedGuideOpened(trip,guide);
  return {api,storage,clock,calls,id,navigator,localStorage,BrowserDate,grantAndPlan,window,openGuide,emitStorage};
}

test('device readback binds only the selected flow and never emits an account stage',async()=>{
  const {api,calls,id}=await browser();
  await api.recordDeviceTripSaved({...context,cityId:'Q90'},guideId);
  await api.recordDeviceTripSaved(context,tripId);
  assert.deepEqual(calls.map(c=>[c.body.stage,c.body.subjectId]),[['device_trip_saved',tripId]]);
  assert.equal(api.readTripFlow(tripId),id);
  assert.equal(api.readTripFlow(guideId),null);
});

test('a matched click uses the bound trip even after another Plan and scopes later actions to that guide',async()=>{
  const {api,calls,id,openGuide}=await browser();
  api.bindTripFlow(tripId,id);
  await api.startJourneyFlow({...context,cityId:'Q90'},'unknown');
  assert.equal(api.readTripFlow(tripId),id);
  assert.deepEqual(api.guideJourneyHeaders(guideId),{});
  openGuide(tripId,guideId);
  assert.equal(calls.at(-1).body.stage,'matched_guide_opened');
  assert.equal(calls.at(-1).body.guideId,guideId);
  assert.equal(calls.at(-1).body.flowId,id);
  assert.equal(api.guideJourneyHeaders(guideId)[header],id);
  assert.deepEqual(api.guideJourneyHeaders(requestId),{});
  assert.ok(calls.every(call=>call.mode==='same-origin' && call.redirect==='error'));
});

test('denial, expiry, lost locks and account invalidation erase all tracking keys and reject late bindings',async()=>{
  for(const reason of ['denied','expired','locks','account']){
    const {api,id,clock,storage,navigator}=await browser();
    api.bindTripFlow(tripId,id);
    await api.recordTripReturn(tripId,actor,new Date(clock.now-day).toISOString());
    assert.equal(api.journeyFlowHeaders(id)[header],id);
    if(reason==='denied')storage.set(analyticsConsentDecisionKey,'denied');
    if(reason==='expired')clock.now+=7*day;
    if(reason==='locks')delete navigator.locks;
    if(reason==='account')api.invalidateAccountViews(null,true);
    api.bindTripFlow(guideId,id);
    assert.deepEqual(api.journeyFlowHeaders(id),{});
    assert.equal(api.readTripFlow(tripId),null);
    for(const key of journeyTrackingKeys)assert.equal(storage.has(key),false);
  }
});

test('return waits 24 hours, claims once per Hong Kong day and omits flow for a different trip',async()=>{
  const {api,id,calls,clock}=await browser();
  api.bindTripFlow(tripId,id);
  const old=new Date(clock.now-day).toISOString();
  await api.recordTripReturn(tripId,actor,new Date(clock.now-day+1).toISOString());
  assert.equal(calls.length,0);
  await Promise.all([api.recordTripReturn(tripId,actor,old),api.recordTripReturn(tripId,actor,old)]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'/api/return-visit');
  assert.deepEqual(calls[0].body,{tripId});
  assert.equal(calls[0].headers[header],id);
  assert.equal(calls[0].headers['X-Kinnso-Intent-Actor'],actor);
  clock.now+=1000;
  await api.recordTripReturn(tripId,actor,old);
  assert.equal(calls.length,2);
  await api.recordTripReturn(guideId,actor,old);
  assert.equal(calls[2].headers[header],undefined);
});

test('repository can only attach journey headers to exact same-origin write routes',async()=>{
  const {api,id,calls}=await browser();
  const headers=api.journeyFlowHeaders(id);
  for (const url of ['/api/trips/import','//other.example/api/trips','https://other.example/api/trips','/api/other']) {
    await api.request(url,'POST',{requestId},undefined,actor,headers);
  }
  assert.deepEqual(calls.map(c=>c.headers[header]),[id,undefined,undefined,undefined]);
  assert.equal(calls[0].mode,'same-origin');
  assert.equal(calls[0].redirect,'error');
});

test('corrupt mapping storage cannot block a product action or leak a token',async()=>{
  const {api,storage}=await browser();
  storage.set(journeyTrackingKeys[1],'{');
  assert.equal(api.readTripFlow(tripId),null);
  assert.deepEqual(api.guideJourneyHeaders(guideId),{});
});

test('a request retry stays with the first click when another trip opens the same guide',async()=>{
  const {api,id,openGuide}=await browser();
  api.bindTripFlow(tripId,id);
  openGuide(tripId,guideId);
  assert.equal(api.guideJourneyHeaders(guideId,requestId)[header],id);
  await api.startJourneyFlow(context,'unknown');
  await api.recordPlannerOpened(context);
  const next=api.flowIdForWithdrawal();
  const otherTrip='55555555-5555-4555-8555-555555555555';
  api.bindTripFlow(otherTrip,next);
  openGuide(otherTrip,guideId);
  assert.equal(api.guideJourneyHeaders(guideId,requestId)[header],id);
  assert.equal(api.guideJourneyHeaders(guideId,tripId)[header],next);
});

test('overlapping account and device guide entries keep their own attribution, including an unmeasured entry',async()=>{
  const {api,id,calls,window}=await browser();
  api.bindTripFlow(tripId,id);
  const accountEntry=api.recordMatchedGuideOpened(tripId,guideId);
  await api.startJourneyFlow(context,'unknown');
  await api.recordPlannerOpened(context);
  const deviceFlow=api.flowIdForWithdrawal();
  const deviceTrip='55555555-5555-4555-8555-555555555555';
  const unmeasuredTrip='66666666-6666-4666-8666-666666666666';
  await api.recordDeviceTripSaved(context,deviceTrip);
  const deviceEntry=api.recordMatchedGuideOpened(deviceTrip,guideId);
  const directEntry=api.recordMatchedGuideOpened(unmeasuredTrip,guideId);
  assert.ok(accountEntry && deviceEntry && accountEntry!==deviceEntry);
  assert.ok(!accountEntry.includes(id) && !deviceEntry.includes(deviceFlow));
  assert.equal(directEntry,'');
  window.location.hash=accountEntry;
  assert.equal(api.guideJourneyHeaders(guideId,requestId)[header],id);
  window.location.hash=deviceEntry;
  assert.equal(api.guideJourneyHeaders(guideId,deviceTrip)[header],deviceFlow);
  assert.equal(api.guideJourneyHeaders(guideId,requestId,true)[header],id);
  window.location.hash=directEntry;
  assert.deepEqual(api.guideJourneyHeaders(guideId,unmeasuredTrip),{});
  assert.deepEqual(calls.filter(call=>call.body.stage==='matched_guide_opened').map(call=>call.body.flowId),[id,deviceFlow]);
});

test('generic creation and receipt recovery cannot inherit a planner header',async()=>{
  const {api,id,calls}=await browser();
  await api.request('/api/trips/creation?requestId='+requestId,'GET',undefined,undefined,actor,api.journeyFlowHeaders(id));
  await api.request('/api/trips','POST',{requestId},undefined,actor,api.journeyFlowHeaders(id));
  assert.deepEqual(calls.map(c=>c.headers[header]),[undefined,undefined]);
});

for (const operation of ['bind','open','planner']) {
  test('another tab invalidating the account during '+operation+' cannot resurrect tracking',async()=>{
    const {api,localStorage,id,calls,openGuide,storage}=await browser();
    if(operation==='open')api.bindTripFlow(tripId,id);
    if(operation==='planner')await api.startJourneyFlow(context,'unknown');
    calls.length=0;
    const otherTab=await browser({consented:false,shared:storage});
    const write=localStorage.setItem;
    let interleaved=false;
    localStorage.setItem=(key,value)=>{
      localStorage.setItem=write;
      otherTab.api.invalidateAccountViews(null,true);
      interleaved=true;
      write(key,value);
    };
    if(operation==='bind')api.bindTripFlow(tripId,id);
    if(operation==='open')openGuide(tripId,guideId);
    if(operation==='planner')await api.recordPlannerOpened(context);
    assert.ok(interleaved);
    assert.equal(api.readTripFlow(tripId),null);
    assert.equal(api.flowIdForWithdrawal(),undefined);
    assert.deepEqual(api.guideJourneyHeaders(guideId),{});
    assert.deepEqual(calls,[]);
    assert.ok(journeyTrackingKeys.every(key=>!storage.has(key)));
  });
}

for (const surface of ['PublicGuideActions','GuideWorkspace']) {
  test(surface+' bookmarks an overlapping account, device, and direct guide entry independently',async()=>{
    const {api,id,localStorage,navigator,BrowserDate}=await browser();
    api.bindTripFlow(tripId,id);
    const accountEntry=api.recordMatchedGuideOpened(tripId,guideId);
    await api.startJourneyFlow(context,'unknown');
    await api.recordPlannerOpened(context);
    const deviceFlow=api.flowIdForWithdrawal();
    const deviceTrip='55555555-5555-4555-8555-555555555555';
    await api.recordDeviceTripSaved(context,deviceTrip);
    const deviceEntry=api.recordMatchedGuideOpened(deviceTrip,guideId);
    const writes=[];
    for(const [i,hash] of [deviceEntry,accountEntry,''].entries()){
      const view=await mount(surface,{id:guideId,guideId,actorId:actor,locale:'en'},{
        guidesGet:async()=>({ok:true,data:{kind:'summary',id:guideId,title:'Guide'}}),
        bookmarksList:async()=>({ok:true,data:{items:[]}}),
        bookmarksToggle:async(...args)=>{writes.push(args);return {ok:true,data:{saved:true}};},
      },'?bookmark=1',{sequence:i,hash,browser:{Date:BrowserDate,localStorage,navigator,fetch:async()=>Response.json({ok:true,data:{id:actor}})}});
      view.unmount();
    }
    assert.deepEqual(writes.map(args=>args[4]?.[header]),[deviceFlow,id,undefined]);
  });

  test(surface+' keeps a remounted bookmark unlinked after consent and a later match',async()=>{
    const {api,storage,localStorage,navigator,BrowserDate,grantAndPlan,openGuide}=await browser({consented:false});
    const writes=[];
    const open=(search,hash='')=>mount(surface,{id:guideId,guideId,actorId:actor,locale:'en'},{
      guidesGet:async()=>({ok:true,data:{kind:'summary',id:guideId,title:'Guide'}}),
      bookmarksList:async()=>({ok:true,data:{items:[]}}),
      bookmarksToggle:async(...args)=>{
        writes.push(args);
        return writes.length===1 ? {ok:false,code:'UNAVAILABLE'} : {ok:true,data:{saved:true}};
      },
    },search,{hash,browser:{Date:BrowserDate,localStorage,navigator,fetch:async()=>Response.json({ok:true,data:{id:actor}})}});
    const original='?bookmark=1&requestId='+requestId;
    const first=await open(original);
    assert.equal(writes.length,1);
    first.unmount();
    assert.equal(storage.size,0,'no attribution decision before consent');

    const flow=await grantAndPlan();
    api.bindTripFlow(tripId,flow);
    const entry=openGuide(tripId,guideId);
    const replay=await open(original);
    replay.unmount();
    assert.deepEqual(writes.map(args=>args.slice(0,4)),Array(2).fill([guideId,true,requestId,actor]));
    assert.deepEqual(writes.map(args=>args[4]?.[header]),[undefined,undefined]);

    // A fresh automatic bookmark with a locally generated ID can still use the match.
    const fresh=await open('?bookmark=1',entry);
    assert.notEqual(writes[2][2],requestId);
    assert.equal(writes[2][4]?.[header],flow);
    fresh.unmount();
  });

  for (const outcome of ['switched','unavailable','same','invalidated']) {
    test(surface+' waits for account synchronization before automatic bookmark, '+outcome,async()=>{
      const {api,id,localStorage,navigator,BrowserDate,openGuide}=await browser();
      api.bindTripFlow(tripId,id);
      openGuide(tripId,guideId);
      // This URL request already had an attribution decision before the remount.
      assert.equal(api.guideJourneyHeaders(guideId,requestId)[header],id);
      const writes=[];
      const gate=Promise.withResolvers();
      let invalidate;
      const view=await mount(surface,{id:guideId,guideId,actorId:actor,locale:'en'},{
        guidesGet:async()=>({ok:true,data:{kind:'summary',id:guideId,title:'Guide'}}),
        bookmarksList:async()=>({ok:true,data:{items:[]}}),
        bookmarksToggle:async(...args)=>{writes.push(args);return {ok:true,data:{saved:true}}},
        subscribeInvalidation:listener=>{invalidate=listener;return ()=>{}},
        syncAccount:async owner=>{
          await gate.promise;
          if(outcome==='unavailable')throw Error('IndexedDB unavailable');
          if(outcome==='switched' && owner===actor)api.invalidateAccountViews(actor,true);
        },
      },'?bookmark=1&requestId='+requestId,{browser:{
        Date:BrowserDate,localStorage,navigator,fetch:async()=>Response.json({ok:true,data:{id:actor}}),
      }});
      assert.equal(writes.length,0,'must not send before checking the prior account');
      if(outcome==='invalidated')invalidate(null);
      gate.resolve();
      await view.settle();
      if(outcome==='invalidated')return assert.equal(writes.length,0);
      assert.equal(writes.length,1);
      assert.deepEqual(writes[0].slice(0,4),[guideId,true,requestId,actor]);
      assert.equal(writes[0][4]?.[header],outcome==='same'?id:undefined);
    });
  }
}

test('an initially unlinked guide request stays unlinked after a matched click',async()=>{
  const {api,id,openGuide}=await browser();
  api.bindTripFlow(tripId,id);
  assert.deepEqual(api.guideJourneyHeaders(guideId,requestId),{});
  openGuide(tripId,guideId);
  assert.deepEqual(api.guideJourneyHeaders(guideId,requestId),{});
  assert.equal(api.guideJourneyHeaders(guideId,tripId)[header],id);
});

test('a stale guide write cannot erase a simultaneous daily return claim',async()=>{
  const {api,id,clock,calls,localStorage,openGuide}=await browser();
  api.bindTripFlow(tripId,id);
  const old=new Date(clock.now-day).toISOString();
  const write=localStorage.setItem;
  let claim;
  localStorage.setItem=(key,value)=>{
    // The other tab claims the day between this tab reading and writing its binding.
    localStorage.setItem=write;
    claim=api.recordTripReturn(tripId,actor,old);
    write(key,value);
  };
  openGuide(tripId,guideId);
  assert.ok(claim);
  await claim;
  await api.recordTripReturn(tripId,actor,old);
  assert.equal(calls.filter(c=>c.url==='/api/return-visit').length,1);
  assert.equal(api.guideJourneyHeaders(guideId)[header],id);
});

test('concurrent tabs share a daily claim and withdrawal removes it',async()=>{
  const {api,id,clock,calls,storage,navigator}=await browser();
  navigator.locks=createWebLocks();
  api.bindTripFlow(tripId,id);
  const old=new Date(clock.now-day).toISOString();
  await Promise.all([api.recordTripReturn(tripId,actor,old),api.recordTripReturn(tripId,actor,old)]);
  assert.equal(calls.length,1);
  storage.set(analyticsConsentDecisionKey,'denied');
  await api.recordTripReturn(tripId,actor,old);
  assert.deepEqual([...storage.keys()],[analyticsConsentDecisionKey,analyticsConsentVersionKey]);
});

test('a restored request without its original consent decision cannot adopt a fresh match',async()=>{
  const {api,id,openGuide}=await browser();
  api.bindTripFlow(tripId,id);
  openGuide(tripId,guideId);
  assert.deepEqual(api.guideJourneyHeaders(guideId,requestId,true),{});
  assert.equal(api.guideJourneyHeaders(guideId,tripId,false)[header],id);
  assert.equal(api.guideJourneyHeaders(guideId,tripId,true)[header],id);
});

for(const syncFirst of [false,true]){
  test('native bookmark sign-in pins attribution on its first submission when account sync '+(syncFirst?'succeeds':'fails'),async()=>{
    const {api,id,localStorage,navigator,BrowserDate}=await browser();
    api.bindTripFlow(tripId,id);
    const hash=api.recordMatchedGuideOpened(tripId,guideId);
    const writes=[];
    const ports={
      guidesGet:async()=>({ok:true,data:{kind:'summary',id:guideId,title:'Guide'}}),
      bookmarksList:async()=>({ok:true,data:{items:[]}}),
      bookmarksToggle:async(...args)=>{
        writes.push(args);
        return writes.length===1?{ok:false,code:'UNAVAILABLE'}:{ok:true,data:{saved:true}};
      },
    };
    const browserPorts={Date:BrowserDate,localStorage,navigator,fetch:async()=>Response.json({ok:true,data:{id:actor}})};
    let signIn;
    const guest=await mount('GuideWorkspace',{id:guideId,actorId:null}, {
      ...ports,navigate:path=>{signIn=new URL(path,'https://journeys.example');},
    },'',{hash,browser:browserPorts});
    guest.button('Bookmark guide').props.onClick();
    guest.unmount();
    const returnUrl=new URL(signIn.searchParams.get('next'),signIn);
    assert.equal(returnUrl.hash,hash);
    assert.equal(writes.length,0);
    const resume=sync=>mount('GuideWorkspace',{id:guideId,actorId:actor},{
      ...ports,syncAccount:async()=>{if(!sync)throw Error('IndexedDB unavailable');},
    },returnUrl.search,{hash:returnUrl.hash,browser:browserPorts});
    const first=await resume(syncFirst);
    first.unmount();
    const replay=await resume(true);
    replay.unmount();
    const expected=syncFirst?id:undefined;
    assert.deepEqual(writes.map(args=>[args[2],args[4]?.[header]]),[
      [returnUrl.searchParams.get('requestId'),expected],
      [returnUrl.searchParams.get('requestId'),expected],
    ]);
  });
}

test('a legacy guide request binding with unknown submission state cannot attribute a replay',async()=>{
  const {api,storage,id,openGuide}=await browser();
  api.bindTripFlow(tripId,id);
  const fragment=openGuide(tripId,guideId);
  const stored=JSON.parse(storage.get(journeyTrackingKeys[1]));
  stored.guideRequests[guideId+':'+requestId]=fragment;
  storage.set(journeyTrackingKeys[1],JSON.stringify(stored));
  assert.deepEqual(api.guideJourneyHeaders(guideId,requestId,true),{});
});

test('public bookmark retry after an unavailable cache check cannot gain attribution',async()=>{
  const {api,id,localStorage,navigator,BrowserDate,openGuide}=await browser();
  api.bindTripFlow(tripId,id);
  openGuide(tripId,guideId);
  const writes=[];
  const view=await mount('PublicGuideActions',{guideId,locale:'en'},{
    bookmarksList:async()=>({ok:true,data:{items:[]}}),
    bookmarksToggle:async(...args)=>{writes.push(args);return {ok:false,code:'UNAVAILABLE'}},
    syncAccount:async()=>{if(!writes.length)throw Error('IndexedDB unavailable')},
  },'?bookmark=1&requestId='+requestId,{browser:{
    Date:BrowserDate,localStorage,navigator,fetch:async()=>Response.json({ok:true,data:{id:actor}}),
  }});
  // A reload on the sign-in return URL may replay this ID without React state.
  assert.deepEqual(api.guideJourneyHeaders(guideId,requestId),{});
  view.elements().find(node=>node.type==='button').props.onClick();
  await view.settle();
  assert.deepEqual(writes.map(args=>[args[2],args[4]?.[header]]),[[requestId,undefined],[requestId,undefined]]);
});

test('only the first conclusive shelf for a consented, bound trip is observed',async()=>{
  const {api,id,calls,storage}=await browser();
  api.bindTripFlow(tripId,id);
  for (const status of ['partial','unavailable','empty','ready']) api.recordShelf?.(tripId,status);
  api.recordShelf?.(guideId,'ready');
  assert.deepEqual(calls.map(({body})=>[body.stage,body.subjectId,body.outcome]),[['shelf_observed',tripId,'empty']]);
  storage.set(analyticsConsentDecisionKey,'denied');
  api.recordShelf?.(tripId,'ready');
  assert.equal(calls.length,1);
});

test('invalidation fences even the first Plan mutation in a fresh grant',async()=>{
  const {api,localStorage,storage,clock,calls}=await browser({consented:false});
  const other=await browser({consented:false,shared:storage});
  storage.set(analyticsConsentDecisionKey,'accepted');
  storage.set(analyticsConsentVersionKey,'v2:'+(clock.now+7*day));
  const write=localStorage.setItem;
  localStorage.setItem=(key,value)=>{
    localStorage.setItem=write;
    other.api.invalidateAccountViews(null,true);
    write(key,value);
  };
  await api.startJourneyFlow(context,'unknown');
  assert.equal(other.api.flowIdForWithdrawal(),undefined);
  assert.deepEqual(calls,[]);
});

test('another tab hitting quota during account invalidation disables the stale grant',async()=>{
  const {api,id,localStorage,storage,clock,calls,grantAndPlan}=await browser();
  const other=await browser({consented:false,shared:storage});
  const invalidateWrite=other.localStorage.setItem;
  other.localStorage.setItem=(key,value)=>{
    if(key===accountGenerationKey)throw new DOMException('Storage full','QuotaExceededError');
    invalidateWrite(key,value);
  };
  const write=localStorage.setItem;
  localStorage.setItem=(key,value)=>{
    localStorage.setItem=write;
    other.api.invalidateAccountViews(null,true);
    write(key,value);
  };
  assert.equal(api.bindTripFlow(tripId,id),false);
  assert.equal(api.hasJourneyConsent(),false);
  assert.equal(other.api.readTripFlow(tripId),null);
  assert.deepEqual(other.api.journeyFlowHeaders(id),{});
  await api.startJourneyFlow(context,'google');
  assert.deepEqual(calls,[]);
  const ordinaryWrite=await api.request('/api/trips/import','POST',{requestId},undefined,actor,api.journeyFlowHeaders(id));
  assert.deepEqual(ordinaryWrite,{ok:true});
  assert.equal(calls[0].headers[header],undefined);
  assert.equal(calls[0].headers['X-Kinnso-Intent-Actor'],actor);
  assert.deepEqual(calls[0].body,{requestId});
  calls.length=0;
  storage.set(analyticsConsentDecisionKey,'denied');
  storage.delete(analyticsConsentVersionKey);
  assert.equal(other.api.flowIdForWithdrawal(),undefined);
  clock.now++;
  other.clock.now=clock.now;
  const regranted=await grantAndPlan();
  assert.notEqual(regranted,id);
  assert.deepEqual(other.api.journeyFlowHeaders(id),{});
  assert.equal(api.hasJourneyConsent(),true);
  assert.equal(storage.get('kinnso.analytics.withdrawal-pending'),undefined);
  assert.ok(storage.get(journeyTrackingKeys[0]));
  assert.equal(api.flowIdForWithdrawal(),regranted);
  assert.equal(api.bindTripFlow(tripId,regranted),true);
});

for(const removalFailure of ['silent','throw']){
  test('failed generation rotation with '+removalFailure+' grant removal fences the old grant across tabs',async()=>{
    const bus=broadcastBus();
    const writer=await browser({consented:false,broadcast:bus.Channel,generation:'1'});
    const storage=writer.storage;
    const grantExpiry=writer.clock.now+7*day;
    storage.set(analyticsConsentDecisionKey,'accepted');
    storage.set(analyticsConsentVersionKey,'v2:'+grantExpiry);
    const id=await writer.grantAndPlan();
    assert.equal(writer.api.bindTripFlow(tripId,id),true);
    assert.equal(writer.api.journeyFlowHeaders(id)[header],id);
    const other=await browser({consented:false,shared:storage,broadcast:bus.Channel});
    const invalidateWrite=other.localStorage.setItem;
    other.localStorage.setItem=(key,value)=>{
      if(key===accountGenerationKey)throw new DOMException('Storage full','QuotaExceededError');
      invalidateWrite(key,value);
    };
    const failedRemove=_key=>{
      if(removalFailure==='throw')throw new DOMException('Storage denied','SecurityError');
    };
    const restoreWriterRemove=writer.localStorage.removeItem;
    const restoreOtherRemove=other.localStorage.removeItem;
    writer.localStorage.removeItem=failedRemove;
    other.localStorage.removeItem=failedRemove;
    const write=writer.localStorage.setItem;
    writer.localStorage.setItem=(key,value)=>{
      writer.localStorage.setItem=write;
      other.api.invalidateAccountViews(null,true);
      write(key,value);
    };
    const nextTrip='55555555-5555-4555-8555-555555555555';
    assert.equal(writer.api.bindTripFlow(nextTrip,id),false);
    assert.equal(storage.get(accountGenerationKey),'1');
    assert.equal(typeof storage.get(analyticsConsentVersionKey),'string');
    assert.equal(storage.get(writer.api.journeyFenceDeniedKey),String(grantExpiry));
    assert.equal(bus.pending.length,1);
    assert.equal(writer.api.hasJourneyConsent(),false);
    assert.equal(other.api.hasJourneyConsent(),false);
    assert.equal(writer.api.readTripFlow(tripId),null);
    assert.deepEqual(writer.api.journeyFlowHeaders(id),{});
    assert.equal(writer.api.flowIdForWithdrawal(),undefined);
    writer.calls.length=0;
    await writer.api.startJourneyFlow(context,'google');
    assert.deepEqual(writer.calls,[]);
    const ordinary=await writer.api.request('/api/trips/import','POST',{requestId},undefined,actor,writer.api.journeyFlowHeaders(id));
    assert.deepEqual(ordinary,{ok:true});
    assert.equal(writer.calls[0].headers[header],undefined);
    assert.equal(writer.calls[0].headers['X-Kinnso-Intent-Actor'],actor);
    writer.calls.length=0;
    bus.deliver();
    assert.equal(writer.api.hasJourneyConsent(),false);
    assert.equal(other.api.hasJourneyConsent(),false);
    writer.localStorage.removeItem=restoreWriterRemove;
    other.localStorage.removeItem=restoreOtherRemove;
    storage.set(analyticsConsentDecisionKey,'denied');
    storage.delete(analyticsConsentVersionKey);
    assert.equal(writer.api.hasJourneyConsent(),false);
    assert.equal(other.api.hasJourneyConsent(),false);
    writer.clock.now++;
    other.clock.now=writer.clock.now;
    const regranted=await writer.grantAndPlan();
    assert.notEqual(regranted,id);
    assert.equal(storage.has(writer.api.journeyFenceDeniedKey),false);
    assert.equal(writer.api.hasJourneyConsent(),true);
    assert.equal(other.api.hasJourneyConsent(),true);
    assert.equal(writer.api.readTripFlow(tripId),null);
    assert.equal(writer.api.journeyFlowHeaders(regranted)[header],regranted);
    assert.equal(other.api.journeyFlowHeaders(regranted)[header],regranted);
    assert.equal(writer.api.bindTripFlow(nextTrip,regranted),true);
  });
}

test('delayed account broadcast and reload observe the durable denial marker',async()=>{
  const bus=broadcastBus();
  const writer=await browser({consented:false,broadcast:bus.Channel,generation:'1'});
  const storage=writer.storage,grantExpiry=writer.clock.now+7*day;
  storage.set(analyticsConsentDecisionKey,'accepted');
  storage.set(analyticsConsentVersionKey,'v2:'+grantExpiry);
  const id=await writer.grantAndPlan();
  assert.equal(writer.api.bindTripFlow(tripId,id),true);
  const other=await browser({consented:false,shared:storage,broadcast:bus.Channel});
  const invalidateWrite=other.localStorage.setItem;
  other.localStorage.setItem=(key,value)=>{
    if(key===accountGenerationKey)throw new DOMException('Storage full','QuotaExceededError');
    invalidateWrite(key,value);
  };
  const failedRemove=_key=>{};
  const restoreWriterRemove=writer.localStorage.removeItem,restoreOtherRemove=other.localStorage.removeItem;
  writer.localStorage.removeItem=failedRemove;
  other.localStorage.removeItem=failedRemove;
  const write=writer.localStorage.setItem;
  writer.localStorage.setItem=(key,value)=>{
    writer.localStorage.setItem=write;
    other.api.invalidateAccountViews(null,true);
    write(key,value);
  };
  const nextTrip='55555555-5555-4555-8555-555555555555';
  assert.equal(writer.api.bindTripFlow(nextTrip,id),false);
  const marker=writer.api.journeyFenceDeniedKey;
  assert.equal(storage.get(marker),String(grantExpiry));
  assert.equal(storage.get(accountGenerationKey),'1');
  assert.equal(typeof storage.get(analyticsConsentVersionKey),'string');
  assert.equal(bus.pending.length,1);
  assert.deepEqual(writer.calls,[]);
  const reloaded=await browser({consented:false,shared:storage,broadcast:bus.Channel});
  const restoreReloadedRemove=reloaded.localStorage.removeItem;
  reloaded.localStorage.removeItem=failedRemove;
  assert.equal(reloaded.api.hasJourneyConsent(),false);
  assert.equal(reloaded.api.readTripFlow(tripId),null);
  assert.deepEqual(reloaded.api.journeyFlowHeaders(id),{});
  assert.equal(reloaded.api.flowIdForWithdrawal(),undefined);
  await reloaded.api.startJourneyFlow(context,'google');
  assert.deepEqual(reloaded.calls,[]);
  writer.localStorage.removeItem=restoreWriterRemove;
  other.localStorage.removeItem=restoreOtherRemove;
  reloaded.localStorage.removeItem=restoreReloadedRemove;
  storage.set(analyticsConsentDecisionKey,'denied');
  storage.delete(analyticsConsentVersionKey);
  assert.equal(writer.api.hasJourneyConsent(),false);
  assert.equal(reloaded.api.hasJourneyConsent(),false);
  writer.clock.now++;
  other.clock.now=reloaded.clock.now=writer.clock.now;
  const regranted=await writer.grantAndPlan();
  assert.notEqual(regranted,id);
  assert.equal(storage.has(marker),false);
  assert.equal(writer.api.hasJourneyConsent(),true);
  assert.equal(other.api.hasJourneyConsent(),true);
  assert.equal(reloaded.api.hasJourneyConsent(),true);
  assert.equal(writer.api.journeyFlowHeaders(regranted)[header],regranted);
  assert.equal(other.api.journeyFlowHeaders(regranted)[header],regranted);
  assert.equal(reloaded.api.journeyFlowHeaders(regranted)[header],regranted);
  assert.equal(bus.pending.length,1);
  bus.deliver();
  assert.equal(storage.has(marker),false);
  assert.equal(writer.api.hasJourneyConsent(),true);
  assert.equal(other.api.hasJourneyConsent(),true);
  assert.equal(reloaded.api.hasJourneyConsent(),true);
  assert.equal(writer.api.journeyFlowHeaders(regranted)[header],regranted);
  assert.equal(other.api.journeyFlowHeaders(regranted)[header],regranted);
  assert.equal(reloaded.api.journeyFlowHeaders(regranted)[header],regranted);
  assert.equal(reloaded.api.bindTripFlow(nextTrip,regranted),true);
});

test('stale storage fallback signals cannot disable a fresh grant',async()=>{
  const sender=await browser({consented:false,generation:'1'});
  const storage=sender.storage,grantExpiry=sender.clock.now+7*day,failureTime=sender.clock.now;
  storage.set(analyticsConsentDecisionKey,'accepted');
  storage.set(analyticsConsentVersionKey,'v2:'+grantExpiry);
  const id=await sender.grantAndPlan();
  assert.equal(sender.api.bindTripFlow(tripId,id),true);
  const receiver=await browser({consented:false,shared:storage});
  const invalidateWrite=sender.localStorage.setItem,writes=[];
  sender.localStorage.setItem=(key,value)=>{
    if(key===accountGenerationKey)throw new DOMException('Storage full','QuotaExceededError');
    writes.push([key,value]);
    invalidateWrite(key,value);
  };
  const originalRemove=sender.localStorage.removeItem;
  const failedRemove=key=>{
    if(key===analyticsConsentVersionKey)return;
    originalRemove(key);
  };
  sender.localStorage.removeItem=failedRemove;
  sender.api.invalidateAccountViews(null,true);
  sender.localStorage.removeItem=originalRemove;
  const fenceKey=accountInvalidationChannel+':journey';
  const tagged=writes.find(([key,value])=>key===fenceKey&&typeof value==='string'&&value.endsWith(':'+grantExpiry));
  assert.ok(tagged,'tagged storage fallback signal');
  assert.equal(storage.get(sender.api.journeyFenceDeniedKey),String(grantExpiry));
  storage.set(analyticsConsentDecisionKey,'denied');
  storage.delete(analyticsConsentVersionKey);
  assert.equal(sender.api.hasJourneyConsent(),false);
  assert.equal(receiver.api.hasJourneyConsent(),false);
  sender.clock.now++;
  receiver.clock.now=sender.clock.now;
  const regranted=await sender.grantAndPlan();
  assert.notEqual(regranted,id);
  assert.equal(storage.has(sender.api.journeyFenceDeniedKey),false);
  assert.equal(sender.api.hasJourneyConsent(),true);
  assert.equal(receiver.api.hasJourneyConsent(),true);
  assert.equal(sender.api.journeyFlowHeaders(regranted)[header],regranted);
  assert.equal(receiver.api.journeyFlowHeaders(regranted)[header],regranted);
  receiver.emitStorage(fenceKey,tagged[1]);
  receiver.emitStorage(fenceKey,journeyFenceFailureSignal+':at:'+failureTime);
  receiver.emitStorage(accountInvalidationChannel,journeyFenceFailureSignal);
  assert.equal(storage.has(sender.api.journeyFenceDeniedKey),false);
  assert.equal(sender.api.hasJourneyConsent(),true);
  assert.equal(receiver.api.hasJourneyConsent(),true);
  assert.equal(sender.api.journeyFlowHeaders(regranted)[header],regranted);
  assert.equal(receiver.api.journeyFlowHeaders(regranted)[header],regranted);
});

test('invalidation without v2 consent leaves new browsers and v1 grants untouched',async()=>{
  const fresh=await browser({consented:false});
  const protectedKeys=new Set([accountGenerationKey,analyticsConsentVersionKey,analyticsConsentDecisionKey,...journeyTrackingKeys]);
  const journeyWrites=[];
  const freshSet=fresh.localStorage.setItem,freshRemove=fresh.localStorage.removeItem;
  fresh.localStorage.setItem=(key,value)=>{if(protectedKeys.has(key))journeyWrites.push(['set',key]);return freshSet(key,value)};
  fresh.localStorage.removeItem=key=>{if(protectedKeys.has(key))journeyWrites.push(['remove',key]);return freshRemove(key)};
  fresh.api.invalidateAccountViews(null,true);
  assert.deepEqual(journeyWrites,[]);
  assert.equal(fresh.storage.size,0);
  const v1=await browser({consented:false});
  const v1Grant='v1:'+(v1.clock.now+day);
  v1.storage.set(analyticsConsentDecisionKey,'accepted');
  v1.storage.set(analyticsConsentVersionKey,v1Grant);
  const quota=()=>{throw new DOMException('Storage full','QuotaExceededError')};
  v1.localStorage.setItem=quota;
  v1.localStorage.removeItem=quota;
  v1.api.invalidateAccountViews(null,true);
  assert.equal(v1.storage.get(analyticsConsentDecisionKey),'accepted');
  assert.equal(v1.storage.get(analyticsConsentVersionKey),v1Grant);
  assert.equal(v1.storage.has(accountGenerationKey),false);
  assert.equal(v1.storage.has(v1.api.journeyFenceDeniedKey),false);
  assert.equal(v1.api.hasJourneyConsent(),false);
});

test('unreadable storage signs a fence failure without touching a v1 grant',async()=>{
  const bus=broadcastBus(),messages=bus.messages;
  const v1=await browser({consented:false,broadcast:bus.Channel});
  const v1Grant='v1:'+(v1.clock.now+day);
  v1.storage.set(analyticsConsentDecisionKey,'accepted');
  v1.storage.set(analyticsConsentVersionKey,v1Grant);
  const denied=()=>{throw new DOMException('Storage denied','SecurityError')};
  v1.localStorage.getItem=denied;
  v1.localStorage.setItem=denied;
  v1.localStorage.removeItem=denied;
  v1.api.invalidateAccountViews(null,true);
  assert.equal(v1.storage.get(analyticsConsentDecisionKey),'accepted');
  assert.equal(v1.storage.get(analyticsConsentVersionKey),v1Grant);
  assert.equal(v1.storage.has(accountGenerationKey),false);
  assert.equal(v1.storage.has(v1.api.journeyFenceDeniedKey),false);
  assert.deepEqual(messages.map(message=>message.journeyFenceFailed),[true]);
});
