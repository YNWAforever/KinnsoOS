import {test} from 'node:test';import assert from 'node:assert/strict';import {randomInt,randomUUID} from 'node:crypto';import {fixture,admin,anonymous} from './local-fixtures.mjs';
test('real trip DTO uses server revision, replays exactly and isolates A from B',async()=>{const f=await fixture();try{const a=await f.actor(),b=await f.actor(),args={p_request_id:randomUUID(),p_payload:{title:'Synthetic trip contract',timezone:'Asia/Tokyo',startDate:null}};const created=await a.client.rpc('create_trip_v2',args);assert.equal(created.error,null);assert.equal(created.data.revision,1);assert.deepEqual(created.data.overrides,[]);assert.deepEqual(created.data.pendingPhotos,[]);assert.deepEqual((await a.client.rpc('create_trip_v2',args)).data,created.data);assert.match((await b.client.rpc('get_trip_snapshot',{p_trip_id:created.data.id})).error.message,/trip_not_found/);assert.ok((await anonymous.rpc('get_trip_snapshot',{p_trip_id:created.data.id})).error);assert.deepEqual(Object.keys(created.data).sort(),['days','destinationId','id','media','overrides','pendingPhotos','revision','startDate','status','timezone','title'].sort());}finally{await f.cleanup()}});


test('account import resolves a reviewed city at creation and replays after a place is withdrawn',async()=>{
 const f=await fixture();
 const cityId='Q'+randomInt(10000000000,99999999999);
 const placeQid='Q'+randomInt(10000000000,99999999999);
 const cityPlaceId=randomUUID(), placeId=randomUUID();
 try{
  const account=await f.actor();
  const destinationId=await f.destination('Synthetic reviewed import city',[]);
  const {error}=await admin.from('places').insert([
   {id:cityPlaceId,name:'Synthetic city mapping',provider_place_id:'wikidata:'+cityId,destination_id:destinationId,timezone:'Asia/Tokyo'},
   {id:placeId,name:'Synthetic reviewed place',provider_place_id:'wikidata:'+placeQid,timezone:'Asia/Tokyo'},
  ]);
  assert.equal(error,null);
  const approval=await admin.from('kinnso_trip_destination_approvals').insert({
   city_qid:cityId,place_id:cityPlaceId,destination_id:destinationId,
  });
  assert.equal(approval.error,null);
  const membership=await admin.from('kinnso_world_place_cities').insert({
   place_id:placeId,place_qid:placeQid,city_qid:cityId,
  });
  assert.equal(membership.error,null);
  const itinerary={title:'Synthetic contextual trip',timezone:'Asia/Tokyo',startDate:null,
   days:[{offset:0,title:'Day 1',stops:[{title:'One stop',travellerNote:'',startMinuteOfDay:null,durationMinutes:null}]}],pendingPhotos:[]};
  const request={p_request_id:randomUUID(),p_source_id:'local:fixture:'+randomUUID(),p_payload:{
   ...itinerary,destinationSelection:{cityId,place:{id:placeId,qid:placeQid}},
  }};
  const legacy={...request,p_request_id:randomUUID(),p_source_id:'local:fixture:'+randomUUID(),p_payload:itinerary};
  const legacyImport=await account.client.rpc('import_local_trip',legacy);
  assert.equal(legacyImport.error,null);
  assert.equal(legacyImport.data.destinationId,null);
  const upgradedReplay=await account.client.rpc('import_local_trip',{...legacy,p_payload:request.p_payload});
  assert.equal(upgradedReplay.error,null);
  assert.deepEqual(upgradedReplay.data,legacyImport.data);

  const imported=await account.client.rpc('import_local_trip',request);
  assert.equal(imported.error,null);
  assert.equal(imported.data.destinationId,destinationId);
  assert.equal(imported.data.days[0].stops[0].title,'One stop');
  const snapshot=await account.client.rpc('get_trip_snapshot',{p_trip_id:imported.data.id});
  assert.equal(snapshot.data.destinationId,destinationId);

  const withdrawn=await admin.from('places').update({status:'hidden'}).eq('id',placeId);
  assert.equal(withdrawn.error,null);
  const replay=await account.client.rpc('import_local_trip',request);
  assert.equal(replay.error,null);
  assert.deepEqual(replay.data,imported.data);
  const newSource=()=>({...request,p_request_id:randomUUID(),p_source_id:'local:fixture:'+randomUUID()});
  const unavailable=await account.client.rpc('import_local_trip',newSource());
  assert.equal(unavailable.error,null);
  assert.equal(unavailable.data.destinationId,null);

  const unreviewed=await admin.from('kinnso_trip_destination_approvals').delete().eq('city_qid',cityId);
  assert.equal(unreviewed.error,null);
  const cityOnly=newSource();
  cityOnly.p_payload={...itinerary,destinationSelection:{cityId}};
  const unapproved=await account.client.rpc('import_local_trip',cityOnly);
  assert.equal(unapproved.error,null);
  assert.equal(unapproved.data.destinationId,null);
 }finally{
  const removed=await admin.from('places').delete().in('id',[cityPlaceId,placeId]);
  await f.cleanup();
  assert.equal(removed.error,null);
 }
});
