import test from 'node:test';import assert from 'node:assert/strict';import {guideDraft,restorableDeviceDrafts} from '../lib/trips/guest-drafts.ts';import {previewLocalImport} from '../lib/trips/import.ts';
test('explicit guest planning copies only a structured itinerary and import treats source credit as unverified',()=>{const guide={id:'guide',title:'Authored route',version:2,days:[{offset:1,title:'Day two',stops:[{title:'Place',startMinuteOfDay:600,durationMinutes:30,travellerNote:'must not copy'}]}]};const draft=guideDraft(guide,'device-trip','local-owner','Asia/Tokyo');draft.days[0].stops[0].travellerNote='Personal draft';assert.equal(guide.days[0].stops[0].travellerNote,'must not copy');const preview=previewLocalImport(draft,'local-owner');assert.equal(preview.ok,true);assert.equal(preview.unverifiedSources,1);assert.equal(preview.payload.days[0].stops[0].source,undefined);assert.equal(previewLocalImport(draft,'other-owner').ok,false)});

const sourceUrl='https://www.kinnso.ai/en/places/tokyo-tower';
const placeId='005bf5f4-35a4-5a6a-b206-039042ceec2c';
function proposalTrip(overrides={}){
 return{
  id:'proposal-trip',ownerId:'guest-owner',purpose:'personal',origin:'manual',
  title:'東京 café walk',timezone:'UTC',startDate:null,pendingPhotos:[],
  proposal:{origin:'assistant-proposal',summary:'Unicode summary 旅程',city:'Paris'},
  days:[{offset:0,title:'Day 1',stops:[
   {title:'Same',placeId,travellerNote:'First note',startMinuteOfDay:null,durationMinutes:null,proposalSourceUrl:sourceUrl},
   {title:'Same',travellerNote:'Second note',startMinuteOfDay:null,durationMinutes:null},
  ]}],
  ...overrides,
 };
}

test('device restore keeps valid proposal metadata and drops malformed metadata without dropping the trip',()=>{
 const saved=proposalTrip();
 const [restored]=restorableDeviceDrafts([structuredClone(saved)]);
 assert.equal(restored.title,saved.title);
 assert.deepEqual(restored.proposal,saved.proposal);
 assert.equal(restored.days[0].stops[0].proposalSourceUrl,sourceUrl);
 assert.equal(restored.days[0].stops[0].placeId,placeId);
 assert.equal(restored.days[0].stops[1].proposalSourceUrl,undefined);

 const malformed=proposalTrip({proposal:{origin:'assistant-proposal',summary:'x'.repeat(1001),city:'Paris'}});
 const [kept]=restorableDeviceDrafts([malformed]);
 assert.equal(kept.title,saved.title);
 assert.equal(kept.proposal,undefined);
 assert.equal(kept.days[0].stops[0].travellerNote,'First note');

 const badUrl=proposalTrip();
 badUrl.days[0].stops[0].proposalSourceUrl='https://example.com/not-a-kinnso-reference';
 const [withoutUrl]=restorableDeviceDrafts([badUrl]);
 assert.equal(withoutUrl.days[0].stops[0].proposalSourceUrl,undefined);
 assert.equal(withoutUrl.proposal.origin,'assistant-proposal');
 assert.equal(withoutUrl.days[0].stops[1].travellerNote,'Second note');
});

test('account import copies supported trip fields and omits proposal metadata, references and Place identifiers',()=>{
 const saved=proposalTrip();
 const preview=previewLocalImport(saved,saved.ownerId);
 assert.equal(preview.ok,true);
 assert.equal(preview.payload.title,saved.title);
 assert.equal(preview.payload.days[0].stops[0].travellerNote,'First note');
 assert.equal(Object.hasOwn(preview.payload,'proposal'),false);
 assert.equal(Object.hasOwn(preview.payload.days[0].stops[0],'proposalSourceUrl'),false);
 assert.equal(Object.hasOwn(preview.payload.days[0].stops[0],'placeId'),false);
 assert.equal(preview.payload.days[0].stops[1].travellerNote,'Second note');
});
