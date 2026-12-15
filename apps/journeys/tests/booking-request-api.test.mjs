import test from 'node:test';
import assert from 'node:assert/strict';
import {route,requestId,tripId,guideId} from './helpers/journey-api.mjs';

const command = {requestId,guideId,startsOn:'2028-02-29',partySize:2,message:'private note'};
const receipt = {id:tripId,guideId,status:'requested'};

test('booking interest uses the confirmed public guide and preserves a 201 during measurement failure',async()=>{
  const api=await route('booking-requests',receipt);
  api.state.down=true;
  const result=await api.post(command);
  assert.equal(result.status,201);
  assert.deepEqual(await result.json(),{ok:true,data:receipt,measurementUnavailable:true});
  assert.deepEqual(api.calls,['kinnso_request_booking_once','record_kinnso_journey_flow']);
  assert.deepEqual(api.events.map(e=>[e.p_stage,e.p_subject_id,e.p_guide_id]),[['booking_interest',tripId,guideId]]);
  assert.doesNotMatch(JSON.stringify(api.events),/private|2028|partySize/);
});

test('unconfirmed and conflicting booking receipts cannot create interest',async()=>{
  const api=await route('booking-requests',null);
  for(const data of [null,{...receipt,id:'invalid'},{...receipt,guideId:requestId},{...receipt,status:'unknown'}]) {
    api.state.data=data;
    await api.post(command);
  }
  api.state.error={message:'idempotency_conflict'};
  assert.equal((await api.post(command)).status,409);
  api.state.lost=true;
  assert.equal((await api.post(command)).status,503);
  assert.deepEqual(api.events,[]);
});

test('a stalled measurement transport cannot hold a durable booking receipt',async()=>{
  const api=await route('booking-requests',receipt);
  api.state.stall=true;
  const result=await Promise.race([api.post(command),new Promise(resolve=>setTimeout(resolve,750))]);
  assert.equal(result?.status,201);
  assert.equal(api.state.signal?.aborted,true,'stop the optional transport at the receipt deadline');
  assert.deepEqual(await result.json(),{ok:true,data:receipt,measurementUnavailable:true});
});

test('two confirmed requests have two stable subjects across receipt replay',async()=>{
  const api=await route('booking-requests',receipt);
  await api.post(command);
  await api.post(command);
  api.state.data={...receipt,id:requestId};
  await api.post({...command,requestId:tripId});
  assert.deepEqual(api.events.map(e=>[e.p_subject_id,e.p_guide_id]),[[tripId,guideId],[tripId,guideId],[requestId,guideId]]);
});
