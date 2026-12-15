import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {transform} from 'esbuild';
import {createContext,runInContext} from 'node:vm';
import * as telemetry from '../lib/telemetry/events.ts';
import * as consent from '../lib/journey-flow/consent.ts';
import {webcrypto} from 'node:crypto';

// A strict IDB boundary enforces transaction store membership and atomic aborts.
async function storage(windowOverride={dispatchEvent(){}}){
 const stores=new Map();
 const db={objectStoreNames:{contains:n=>stores.has(n)},createObjectStore:n=>stores.set(n,new Map()),close(){},transaction(names){
  names=Array.isArray(names)?names:[names];const copies=new Map(names.map(n=>{assert.ok(stores.has(n));return[n,new Map(stores.get(n))]}));let pending=0,aborted=false,finished=false;
  const tx={abort(){aborted=true;queueMicrotask(()=>tx.onabort?.());},objectStore(n){if(!copies.has(n))throw Error('NotFoundError: store outside transaction');const copy=copies.get(n);return{get(key){pending++;const r={};queueMicrotask(()=>{r.result=structuredClone(copy.get(key));r.onsuccess?.();pending--;complete();});return r;},put(value){copy.set(value.key,structuredClone(value));},delete:key=>copy.delete(key),clear:()=>copy.clear()};}};
  function complete(){queueMicrotask(()=>{if(!pending&&!aborted&&!finished){finished=true;for(const[n,copy]of copies)stores.set(n,copy);tx.oncomplete?.();}});}complete();return tx;
 }};
 const indexedDB={open(){const r={result:db};queueMicrotask(()=>{r.onupgradeneeded?.();r.onsuccess?.();});return r;}};
 const source=await transform(await readFile(new URL('../lib/trips/local-drafts.ts',import.meta.url),'utf8'),{loader:'ts',format:'cjs'}),module={exports:{}};
 runInContext(source.code,createContext({module,exports:module.exports,require:name=>{
  if(name==='../telemetry/events.ts')return telemetry;
  if(name==='../journey-flow/client.ts')return {disableJourneyMeasurementForGrant(){}};
  assert.equal(name,'../journey-flow/consent.ts');
  return consent;
  },indexedDB,crypto:webcrypto,TextEncoder,window:windowOverride,CustomEvent:class{},structuredClone}));return module.exports;
}
const uuid='11111111-1111-4111-8111-111111111111';
test('published legacy guide identifiers can read an empty creation journal without weakening request validation',async()=>{
 const s=await storage();await s.synchronizeAccountCache('A');
 const guideId='e1c2820d-25e5-9795-54b5-637be546e04a';
 assert.equal(await s.readPendingCreation('A',guideId),null);
 await assert.rejects(s.readPendingCreation('A','invalid-guide'),/INVALID_CREATION/);
 await assert.rejects(s.savePendingCreation('A',{requestId:guideId,guideId:null,version:null,flowId:null,tripId:null},{title:'Test',timezone:'UTC',startDate:null}),/INVALID_CREATION/);
});
const value={version:1,draft:{notes:'Owned original'},pending:{requestId:uuid,command:{type:'submitEvidence',notes:'Exact original'}}};
test('an invalid creation time zone is refused before retaining a frozen request',async()=>{
 const s=await storage();await s.synchronizeAccountCache('A');
 const intent={requestId:uuid,guideId:null,version:null,flowId:null,tripId:null};
 await assert.rejects(s.savePendingCreation('A',intent,{title:'Private title',timezone:'Not/A_Time_Zone',startDate:null}),/INVALID_CREATION/);
 assert.equal(await s.readPendingCreation('A',null),null);
});
test('creation recovery freezes its original payload; logout retains only the actor-bound opaque receipt',async()=>{
 const s=await storage(),guideId='22222222-2222-4222-8222-222222222222',tripId='33333333-3333-4333-8333-333333333333';
 const intent={requestId:uuid,guideId,version:1,flowId:tripId,tripId:null},input={title:'Private title',startDate:null,timezone:'UTC'};
 assert.equal(typeof s.savePendingCreation,'function');
 await s.synchronizeAccountCache('A');await s.savePendingCreation('A',intent,input);
 await assert.rejects(s.savePendingCreation('A',{...intent,requestId:tripId},input),/PENDING_DRAFT/);
 await assert.rejects(s.savePendingCreation('A',intent,{...input,title:'Changed'}),/PENDING_DRAFT/);
 assert.equal(await s.readPendingCreation('B',guideId),null);
 await s.clearAccountCaches();await s.synchronizeAccountCache('B');assert.equal(await s.readPendingCreation('B',guideId),null);
 await s.synchronizeAccountCache('A');const reopened=await s.readPendingCreation('A',guideId);assert.equal(reopened.input,null);assert.equal(reopened.intent.requestId,uuid);
 await assert.rejects(s.savePendingCreation('A',intent,{...input,title:'Replacement after logout'}),/PENDING_DRAFT/);
 assert.equal(typeof s.restoreOriginalCreation,'function');
 await assert.rejects(s.restoreOriginalCreation('A',guideId,uuid,{...input,title:'Replacement after logout'}),/ORIGINAL_INPUT_MISMATCH/);
 await assert.rejects(s.restoreOriginalCreation('B',guideId,uuid,input),/CACHE_ACCOUNT_CHANGED/);
 assert.deepEqual(JSON.parse(JSON.stringify(await s.restoreOriginalCreation('A',guideId,uuid,input))),input);
 assert.equal((await s.readPendingCreation('A',guideId)).intent.requestId,uuid);
 await assert.rejects(s.recordCreatedTrip('B',guideId,uuid,tripId),/CACHE_ACCOUNT_CHANGED/);
 await s.recordCreatedTrip('A',guideId,uuid,tripId);assert.equal((await s.readPendingCreation('A',guideId)).intent.tripId,tripId);
 await s.clearPendingCreation('A',guideId,'wrong');assert.ok(await s.readPendingCreation('A',guideId));
 await s.clearPendingCreation('A',guideId,uuid);assert.equal(await s.readPendingCreation('A',guideId),null);
});
test('workspace IDB recovery participates in the account transaction and remains invisible to another owner',async()=>{const s=await storage();await s.synchronizeAccountCache('A');await s.saveLocalWorkspaceRecovery('A','mission:1',value);assert.deepEqual(JSON.parse(JSON.stringify(await s.readLocalWorkspaceRecovery('A','mission:1'))),value);assert.equal(await s.readLocalWorkspaceRecovery('B','mission:1'),null);await assert.rejects(s.saveLocalWorkspaceRecovery('B','mission:1',value),/CACHE_ACCOUNT_CHANGED/);});
test('unknown recovery cannot replace its UUID or payload, and only exact terminal receipt clearing releases it',async()=>{const s=await storage();await s.synchronizeAccountCache('A');await s.saveLocalWorkspaceRecovery('A','mission:1',value);await s.saveLocalWorkspaceRecovery('A','mission:1',value);await assert.rejects(s.saveLocalWorkspaceRecovery('A','mission:1',{...value,pending:{...value.pending,command:{type:'submitEvidence',notes:'Changed'}}}),/PENDING_DRAFT/);await assert.rejects(s.saveLocalWorkspaceRecovery('A','mission:1',{...value,pending:null}),/PENDING_DRAFT/);await s.clearLocalWorkspaceRecovery('A','mission:1','wrong');assert.ok(await s.readLocalWorkspaceRecovery('A','mission:1'));await s.clearLocalWorkspaceRecovery('A','mission:1',uuid);assert.equal(await s.readLocalWorkspaceRecovery('A','mission:1'),null);});
test('account switch and explicit logout clear recovery with existing private snapshots and trip drafts',async()=>{const s=await storage();await s.synchronizeAccountCache('A');await s.saveLocalWorkspaceRecovery('A','mission:1',value);await s.synchronizeAccountCache('B');await s.synchronizeAccountCache('A');assert.equal(await s.readLocalWorkspaceRecovery('A','mission:1'),null);await s.saveLocalWorkspaceRecovery('A','mission:1',value);await s.clearAccountCaches();await s.synchronizeAccountCache('A');assert.equal(await s.readLocalWorkspaceRecovery('A','mission:1'),null);});

test('definite request release atomically preserves the draft, rejects another owner, and cannot release a different pending UUID',async()=>{const s=await storage();await s.synchronizeAccountCache('A');await s.saveLocalWorkspaceRecovery('A','mission:1',value);await s.releaseLocalWorkspaceRecovery('A','mission:1','wrong');assert.deepEqual(JSON.parse(JSON.stringify(await s.readLocalWorkspaceRecovery('A','mission:1'))),value);await assert.rejects(s.releaseLocalWorkspaceRecovery('B','mission:1',uuid),/CACHE_ACCOUNT_CHANGED/);await s.releaseLocalWorkspaceRecovery('A','mission:1',uuid);assert.deepEqual(JSON.parse(JSON.stringify(await s.readLocalWorkspaceRecovery('A','mission:1'))),{...value,pending:null});const next={...value,pending:{requestId:'22222222-2222-4222-8222-222222222222',command:{type:'submitEvidence',notes:'Corrected explicit intent'}}};await s.saveLocalWorkspaceRecovery('A','mission:1',next);assert.deepEqual(JSON.parse(JSON.stringify(await s.readLocalWorkspaceRecovery('A','mission:1'))),next);});

test('acknowledgement atomically persists the remaining draft and releases only its exact receipt',async()=>{
 const s=await storage();await s.synchronizeAccountCache('A');await s.saveLocalWorkspaceRecovery('A','support',value);
 const remaining={notes:'Another unsent draft'};
 await assert.rejects(s.completeLocalWorkspaceRecovery('A','support','wrong',remaining),/PENDING_DRAFT/);
 assert.deepEqual(JSON.parse(JSON.stringify(await s.readLocalWorkspaceRecovery('A','support'))),value);
 await s.completeLocalWorkspaceRecovery('A','support',uuid,remaining);
 assert.deepEqual(JSON.parse(JSON.stringify(await s.readLocalWorkspaceRecovery('A','support'))),{version:1,draft:remaining,pending:null});
});

test('acknowledgement cannot cross accounts or replace a journal with an oversized draft',async()=>{
 const s=await storage();await s.synchronizeAccountCache('A');await s.saveLocalWorkspaceRecovery('A','support',value);
 await assert.rejects(s.completeLocalWorkspaceRecovery('B','support',uuid,{}),/CACHE_ACCOUNT_CHANGED/);
 await assert.rejects(s.completeLocalWorkspaceRecovery('A','support',uuid,{text:'x'.repeat(80000)}),/INVALID_RECOVERY/);
 assert.deepEqual(JSON.parse(JSON.stringify(await s.readLocalWorkspaceRecovery('A','support'))),value);
 await s.synchronizeAccountCache('B');
 await assert.rejects(s.completeLocalWorkspaceRecovery('A','support',uuid,{}),/CACHE_ACCOUNT_CHANGED/);
});

const adoption={guideId:uuid,tripId:'22222222-2222-4222-8222-222222222222',version:1,revision:3,requestId:uuid,flowId:'33333333-3333-4333-8333-333333333333'};
test('opaque adoption intent survives reopen and logout but remains hidden from a different current owner',async()=>{
 const s=await storage();assert.equal(typeof s.savePendingAdoption,'function');
 await s.synchronizeAccountCache('A');await s.savePendingAdoption('A',adoption);
 assert.deepEqual(JSON.parse(JSON.stringify(await s.readPendingAdoption('A',uuid))),adoption);
 await s.clearAccountCaches();await s.synchronizeAccountCache('B');
 assert.equal(await s.readPendingAdoption('A',uuid),null);
 assert.equal(await s.readPendingAdoption('B',uuid),null);
 await s.synchronizeAccountCache('A');
 assert.deepEqual(JSON.parse(JSON.stringify(await s.readPendingAdoption('A',uuid))),adoption);
});
test('an unresolved adoption cannot change payload or request identity, and only its owner can release it',async()=>{
 const s=await storage();assert.equal(typeof s.savePendingAdoption,'function');await s.synchronizeAccountCache('A');
 await s.savePendingAdoption('A',adoption);await s.savePendingAdoption('A',adoption);
 for(const patch of [{revision:4},{tripId:uuid},{requestId:adoption.tripId}])await assert.rejects(s.savePendingAdoption('A',{...adoption,...patch}),/PENDING_DRAFT/);
 await s.clearPendingAdoption('A',uuid,'wrong');assert.ok(await s.readPendingAdoption('A',uuid));
 await assert.rejects(s.clearPendingAdoption('B',uuid,uuid),/CACHE_ACCOUNT_CHANGED/);
 await s.clearPendingAdoption('A',uuid,uuid);assert.equal(await s.readPendingAdoption('A',uuid),null);
 await assert.rejects(s.savePendingAdoption('A',{...adoption,privateNote:'do not store this'}),/INVALID_ADOPTION/);
});


test('first-attempt rejection release CAS checks owner, request and original input hash',async()=>{
 const s=await storage(),next='22222222-2222-4222-8222-222222222222';
 const intent={requestId:uuid,guideId:null,version:null,flowId:null,tripId:null},input={title:'Original private input',timezone:'UTC',startDate:null};
 await s.synchronizeAccountCache('A');await s.savePendingCreation('A',intent,input);
 assert.equal(typeof s.clearRejectedCreation,'function');
 await assert.rejects(s.clearRejectedCreation('B',null,uuid,input),/CACHE_ACCOUNT_CHANGED/);
 await assert.rejects(s.clearRejectedCreation('A',null,next,input),/PENDING_DRAFT/);
 await assert.rejects(s.clearRejectedCreation('A',null,uuid,{...input,title:'Newer input'}),/PENDING_DRAFT/);
 assert.equal((await s.readPendingCreation('A',null)).intent.requestId,uuid);
 await s.clearRejectedCreation('A',null,uuid,input);assert.equal(await s.readPendingCreation('A',null),null);
 await s.savePendingCreation('A',{...intent,requestId:next},input);
 await assert.rejects(s.clearRejectedCreation('A',null,uuid,input),/PENDING_DRAFT/);
 assert.equal((await s.readPendingCreation('A',null)).intent.requestId,next);
});
test('rejection release cannot discard an already confirmed trip receipt',async()=>{
 const s=await storage(),trip='22222222-2222-4222-8222-222222222222',input={title:'Confirmed input',timezone:'UTC',startDate:null};
 await s.synchronizeAccountCache('A');await s.savePendingCreation('A',{requestId:uuid,guideId:null,version:null,flowId:null,tripId:null},input);
 await s.recordCreatedTrip('A',null,uuid,trip);
 await assert.rejects(s.clearRejectedCreation('A',null,uuid,input),/PENDING_DRAFT/);
 assert.equal((await s.readPendingCreation('A',null)).intent.tripId,trip);
});

test('account invalidation and cache synchronization default measuring off and preserve warm v2 storage',async()=>{
 const watched=new Set([consent.accountGenerationKey,...consent.journeyTrackingKeys,
  telemetry.analyticsConsentDecisionKey,telemetry.analyticsConsentVersionKey]);
 const entries=new Map([
  [consent.accountGenerationKey,'7'],
  ...consent.journeyTrackingKeys.map(key=>[key,'{"warm":true}']),
  [telemetry.analyticsConsentDecisionKey,'accepted'],
  [telemetry.analyticsConsentVersionKey,'v2:'+(Date.now()+60000)],
 ]);
 const localStorage={getItem:key=>entries.get(key)??null,setItem:(key,value)=>entries.set(key,String(value)),removeItem:key=>entries.delete(key)};
 const selected=()=>Object.fromEntries([...entries].filter(([key])=>watched.has(key)));
 const warm=selected();
 const s=await storage({localStorage,dispatchEvent(){}});
 await s.synchronizeAccountCache('A');
 await s.synchronizeAccountCache('B');
 assert.deepEqual(selected(),warm,'default cache synchronization must not touch journey measurement storage');
 s.invalidateAccountViews(null);
 assert.deepEqual(selected(),warm,'default account invalidation must not touch journey measurement storage');
 await s.synchronizeAccountCache('A',true);
 assert.notEqual(entries.get(consent.accountGenerationKey),warm[consent.accountGenerationKey]);
 for(const key of consent.journeyTrackingKeys)assert.equal(entries.has(key),false);
});
