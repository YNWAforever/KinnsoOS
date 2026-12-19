import {test} from 'node:test';import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {prepareManualTripDraft} from '../lib/studio/manual-trip.ts';
import {restorableDeviceDrafts} from '../lib/trips/guest-drafts.ts';

const importer=await import('../lib/trips/import.ts').catch(()=>({}));
test('import preview scopes to selected owner and strips demo trust and business fields',()=>{
 assert.equal(typeof importer.previewLocalImport,'function');
 const input={ownerId:'local-owner',title:'Route',timezone:'Asia/Tokyo',startDate:null,days:[{offset:0,title:'Day',stops:[{title:'Place',placeId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',travellerNote:'Private',source:{creatorId:'fake'},role:'ops'}]}],payout:{amount:100}};
 const preview=importer.previewLocalImport(input,'local-owner');assert.equal(preview.ok,true);assert.equal(preview.payload.days[0].stops[0].source,undefined);assert.equal(preview.payload.payout,undefined);
 assert.equal(Object.hasOwn(preview.payload.days[0].stops[0],'placeId'),false);
 assert.equal(importer.previewLocalImport(input,'other').ok,false);
 assert.equal(importer.previewLocalImport({...input,days:Array(31).fill(input.days[0])},'local-owner').ok,false);
});

test('a recovered device trip carries its bounded selection through the account import endpoint', async () => {
 const tripIntent={planSource:'place',cityId:'Q1490',placeId:'Q615183',locale:'en',
  destinationId:'22222222-2222-4222-8222-222222222222'};
 const draft=prepareManualTripDraft({title:'Tokyo weekend',timezone:'Asia/Tokyo',startDate:'',
  note:'',days:[{title:'Day 1',stops:['Sensō-ji']}],destinationId:tripIntent.destinationId,tripIntent},
 {id:'tokyo-fixture',ownerId:'guest-tokyo'});
 const [restored]=restorableDeviceDrafts([structuredClone(draft)]);
 const preview=importer.previewLocalImport(restored,draft.ownerId);
 assert.equal(preview.ok,true);
 assert.deepEqual(preview.payload.tripIntent,tripIntent);

 const calls=[];
 const bundle=await build({
  entryPoints:[fileURLToPath(new URL('../app/api/trips/import/route.ts',import.meta.url))],
  bundle:true,write:false,platform:'node',format:'cjs',
  plugins:[{name:'import-rpc-boundary',setup(builder){
   builder.onResolve({filter:/journey-flow\/write$/},()=>({path:'journey',namespace:'import-test'}));
   builder.onResolve({filter:/lib\/api\/server$/},()=>({path:'api',namespace:'import-test'}));
   builder.onResolve({filter:/lib\/telemetry\/server$/},()=>({path:'telemetry',namespace:'import-test'}));
   builder.onLoad({filter:/.*/,namespace:'import-test'},({path})=>({contents:path==='journey'?'export const confirmedJourney=async()=>({}),confirmedTripId=()=>undefined':path==='api'?`
    export const apiContext=async()=>({client:{rpc:globalThis.__tripImportRpc},actor:{id:'account'}});
    export const boundedBody=request=>request.json();
    export const reply=body=>Response.json(body);
    export const failure=(code,status)=>Response.json({ok:false,code},{status});
    export const backendFailure=()=>failure('UNAVAILABLE',503);
   `:`
    export const timedRpc=(client,name,payload)=>client.rpc(name,payload);
    export const successEvent=async()=>{};
   `}));
  }}],
 });
 const module={exports:{}};
 globalThis.__tripImportRpc=async (name,args)=>{
  calls.push({name,args});return {data:{id:'account-trip'},error:null};
 };
 const post=payload=>module.exports.POST(new Request('http://localhost/api/trips/import',{
  method:'POST',body:JSON.stringify({requestId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sourceId:preview.sourceId,payload}),
 }));
 try{
  new Function('module','exports',bundle.outputFiles[0].text)(module,module.exports);
  assert.equal((await post(preview.payload)).status,200);
  assert.equal(calls.length,1);
  assert.equal(calls[0].name,'import_local_trip');
  const {tripIntent:_,...itinerary}=preview.payload;
  assert.deepEqual(calls[0].args.p_payload,{...itinerary,destinationSelection:{cityId:'Q1490',
   place:{id:'edade34e-75b1-5aba-a31b-da600c8789c4',qid:'Q615183'}}});
  assert.equal((await post({...preview.payload,tripIntent:{planSource:'answer',cityId:'Q1490',locale:'en',
   topic:'osaka-castle-approaches',destinationId:null}})).status,400);
  assert.equal(calls.length,1);
 }finally{delete globalThis.__tripImportRpc;}
});

test('Japanese device display preference is excluded from the account import payload',()=>{
 const draft=prepareManualTripDraft({title:'Route',timezone:'Asia/Tokyo',startDate:'',note:'',days:[{title:'Day 1',stops:['Temple']}]},{id:'ja-copy',ownerId:'guest-owner'});
 const result=importer.previewLocalImport({...draft,presentationLocale:'ja'},draft.ownerId);
 assert.equal(result.ok,true);assert.equal(Object.hasOwn(result.payload,'presentationLocale'),false);
});
