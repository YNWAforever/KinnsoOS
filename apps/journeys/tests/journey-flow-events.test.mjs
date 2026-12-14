import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {analyticsConsentDecisionKey,analyticsConsentVersionKey} from '../lib/telemetry/events.ts';
import {journeyTrackingKeys} from '../lib/journey-flow/consent.ts';
import {actor,context,tripId,guideId,requestId} from './helpers/journey-api.mjs';

const bundle = await build({stdin:{contents:`
  export * from './lib/journey-flow/client';
  export {invalidateAccountViews} from './lib/trips/local-drafts';
  export {request} from './lib/trips/repository';`,resolveDir:process.cwd()},
  bundle:true,write:false,format:'cjs',platform:'browser'});
const day=86400000;
const header='X-Kinnso-Journey-Flow';

async function browser(){
  const clock={now:Date.parse('2026-12-12T15:59:59Z')};
  const storage=new Map([[analyticsConsentDecisionKey,'accepted'],[analyticsConsentVersionKey,'v2:'+(clock.now+7*day)]]);
  const localStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
  const navigator={locks:{request:async (_, ...args)=>args.at(-1)({})}};
  const calls=[];
  const fetch=async (url,init)=>{calls.push({url,...init,body:init.body && JSON.parse(init.body)});return Response.json({ok:true})};
  const module={exports:{}};
  new Function('module','exports','localStorage','navigator','fetch','window','Date','BroadcastChannel',bundle.outputFiles[0].text)(
    module,module.exports,localStorage,navigator,fetch,{localStorage,dispatchEvent(){}},class extends Date{static now(){return clock.now}},undefined);
  const api=module.exports;
  await api.startJourneyFlow(context,'google');
  await api.recordPlannerOpened(context);
  const id=calls[0].body.flowId;
  calls.length=0;
  return {api,storage,clock,calls,id,navigator};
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
  const {api,calls,id}=await browser();
  api.bindTripFlow(tripId,id);
  await api.startJourneyFlow({...context,cityId:'Q90'},'unknown');
  assert.equal(api.readTripFlow(tripId),id);
  assert.deepEqual(api.guideJourneyHeaders(guideId),{});
  await api.recordMatchedGuideOpened(tripId,guideId);
  assert.equal(calls.at(-1).body.stage,'matched_guide_opened');
  assert.equal(calls.at(-1).body.guideId,guideId);
  assert.equal(calls.at(-1).body.flowId,id);
  assert.equal(api.guideJourneyHeaders(guideId)[header],id);
  assert.deepEqual(api.guideJourneyHeaders(requestId),{});
  assert.ok(calls.every(call=>call.mode==='same-origin' && call.redirect==='error'));
});

test('denial, expiry, lost locks and account invalidation erase both keys and reject late bindings',async()=>{
  for(const reason of ['denied','expired','locks','account']){
    const {api,id,clock,storage,navigator}=await browser();
    api.bindTripFlow(tripId,id);
    assert.equal(api.journeyFlowHeaders(id)[header],id);
    if(reason==='denied')storage.set(analyticsConsentDecisionKey,'denied');
    if(reason==='expired')clock.now+=7*day;
    if(reason==='locks')delete navigator.locks;
    if(reason==='account')api.invalidateAccountViews(null);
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
  for (const url of ['/api/trips','//other.example/api/trips','https://other.example/api/trips','/api/other']) {
    await api.request(url,'POST',{requestId},undefined,actor,headers);
  }
  assert.deepEqual(calls.map(c=>c.headers[header]),[id,undefined,undefined,undefined]);
  assert.equal(calls[0].mode,'same-origin');
  assert.equal(calls[0].redirect,'error');
});

test('creation retries never pick up the next planner flow',async()=>{
  const {api,id}=await browser();
  assert.equal(api.creationJourney(requestId,false),id);
  assert.equal(api.creationJourney(requestId,true),id);
  await api.startJourneyFlow(context,'unknown');
  await api.recordPlannerOpened(context);
  assert.equal(api.creationJourney(requestId,true),null);
  api.bindTripFlow(tripId,id);
  assert.equal(api.readTripFlow(tripId),null);
});

test('corrupt mapping storage cannot block a product action or leak a token',async()=>{
  const {api,storage}=await browser();
  storage.set(journeyTrackingKeys[1],'{');
  assert.equal(api.readTripFlow(tripId),null);
  assert.deepEqual(api.guideJourneyHeaders(guideId),{});
});

test('a request retry stays with the first click when another trip opens the same guide',async()=>{
  const {api,id}=await browser();
  api.bindTripFlow(tripId,id);
  api.recordMatchedGuideOpened(tripId,guideId);
  assert.equal(api.guideJourneyHeaders(guideId,requestId)[header],id);
  await api.startJourneyFlow(context,'unknown');
  await api.recordPlannerOpened(context);
  const next=api.flowIdForWithdrawal();
  const otherTrip='55555555-5555-4555-8555-555555555555';
  api.bindTripFlow(otherTrip,next);
  api.recordMatchedGuideOpened(otherTrip,guideId);
  assert.equal(api.guideJourneyHeaders(guideId,requestId)[header],id);
  assert.equal(api.guideJourneyHeaders(guideId,tripId)[header],next);
});

test('receipt recovery sends the journey only to the authorized creation lookup',async()=>{
  const {api,id,calls}=await browser();
  await api.request('/api/trips/creation?requestId='+requestId,'GET',undefined,undefined,actor,api.journeyFlowHeaders(id));
  assert.equal(calls[0].headers[header],id);
  assert.equal(calls[0].mode,'same-origin');
});

test('an explicit rejection releases the creation flow for a corrected command',async()=>{
  const {api,id}=await browser();
  assert.equal(api.creationJourney(requestId,false),id);
  api.releaseRejectedJourney(requestId);
  assert.equal(api.creationJourney(guideId,false),id);
});
