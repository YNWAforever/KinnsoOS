import test from 'node:test';
import assert from 'node:assert/strict';
import {route,context,requestId,tripId,flowId,guideId} from './helpers/journey-api.mjs';

const create = {requestId,input:{title:'private',timezone:'UTC'}};
const receipt = {id:tripId,revision:1};

test('confirmed trip retries have one ledger identity and no private fields', async () => {
  const api = await route('trips',receipt);
  for (let i=0;i<2;i++) assert.equal((await api.post(create)).status,201);
  assert.deepEqual(api.calls.slice(0,2),['create_trip_v2','record_kinnso_journey_flow']);
  assert.deepEqual([...new Set(api.events.map(e=>JSON.stringify(e)))].map(s=>JSON.parse(s)),[{
    p_flow_id:flowId,p_stage:'account_trip_saved',p_subject_id:tripId,p_guide_id:null,
    p_surface:'city',p_content:'Q1490',p_locale:'en',p_source:null,
  }]);
});

test('account import measures its new account receipt, never the device ID', async () => {
  const api = await route('trips/import',{...receipt,pendingPhotos:[]});
  const input = {requestId,sourceId:'local:guest:'+guideId,payload:{...create.input,tripIntent:context}};
  assert.equal((await api.post(input)).status,200);
  assert.deepEqual(api.events.map(e=>[e.p_stage,e.p_subject_id]),[['account_trip_saved',tripId]]);
  await api.post(input,{'X-Kinnso-Journey-Context':JSON.stringify({...context,cityId:'Q90'})});
  assert.equal(api.events.length,1);
});

test('failed, malformed, unknown or wrong-account trip writes never link', async () => {
  const api = await route('trips',receipt);
  assert.equal((await api.post(create,{'X-Kinnso-Intent-Actor':guideId})).status,401);
  assert.equal((await api.post({})).status,400);
  api.state.data={id:'bad'};
  await api.post(create);
  api.state.data=receipt;
  api.state.error={message:'idempotency_conflict'};
  assert.equal((await api.post(create)).status,409);
  api.state.lost=true;
  assert.equal((await api.post(create)).status,503);
  assert.deepEqual(api.events,[]);
});

test('missing or expired grant, disabled flag and malformed flow headers preserve creation', async () => {
  const api = await route('trips',receipt);
  for (const headers of [{cookie:''},{cookie:'kinnso-analytics-consent=v1:accepted'},
    {'X-Kinnso-Journey-Flow':'bad'},{'X-Kinnso-Journey-Context':'{}'}]) {
    assert.deepEqual(await (await api.post(create,headers)).json(),{ok:true,data:receipt});
  }
  api.env.KINNSO_JOURNEY_FLOW_ENABLED='false';
  assert.equal((await api.post(create)).status,201);
  assert.deepEqual(api.events,[]);
});

test('writer 503 reports measurementUnavailable without failing the trip', async () => {
  const api = await route('trips',receipt);
  api.state.down=true;
  const response=await api.post(create);
  assert.equal(response.status,201);
  assert.deepEqual(await response.json(),{ok:true,data:receipt,measurementUnavailable:true});
});

test('only a confirmed positive bookmark links the matching guide', async () => {
  const api = await route('bookmarks',{saved:true});
  const command = {requestId,guideId,desiredState:true};
  await api.post({...command,desiredState:false});
  api.state.data={saved:'true'};
  await api.post(command);
  api.state.data={saved:true};
  await api.post(command);
  assert.deepEqual(api.events.map(e=>[e.p_stage,e.p_guide_id]),[['matched_guide_bookmarked',guideId]]);
});

test('only an accepted return of an owned trip can link', async () => {
  const api = await route('return-visit',{accepted:false});
  await api.post({tripId});
  api.state.data={accepted:true};
  await api.post({tripId:guideId});
  api.state.createdAt=new Date().toISOString();
  await api.post({tripId});
  delete api.state.createdAt;
  await api.post({tripId});
  assert.deepEqual(api.events.map(e=>[e.p_stage,e.p_subject_id]),[['trip_returned',tripId]]);
});

test('lost acknowledgement recovery only links a nonempty authoritative creation receipt',async()=>{
  const api=await route('trips/creation',{tripId:null});
  const query='?requestId='+requestId;
  assert.equal((await api.post(null,{},query)).status,200);
  api.state.data={tripId};
  assert.equal((await api.post(null,{},query)).status,200);
  assert.deepEqual(api.events.map(e=>[e.p_stage,e.p_subject_id]),[['account_trip_saved',tripId]]);
});
