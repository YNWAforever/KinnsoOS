import type {GuideSnapshot} from '../contracts/trips';
import {tripScheduleIssue} from './input-validation.ts';
import {readTripIntentContext, type TripIntentContext} from '../journey-flow/contracts.ts';
import {uuid} from '../api/validation.ts';
import {parseAgentDraft} from '../agent-connect/draft.ts';
type DraftSource={guideId:string;version:number};
export type GuideContext={cityId:string;destinationId:string};
export type GuestTrip={id:string;ownerId:string;purpose:'personal';origin?:'manual';presentationLocale?:'ja';title:string;timezone:string;startDate:string|null;source?:DraftSource;destinationId?:string;tripIntent?:TripIntentContext;guideContext?:GuideContext;proposal?:{origin:'assistant-proposal';summary:string;city:string};days:{offset:number;title:string;stops:{title:string;placeId?:string;travellerNote:string;startMinuteOfDay:number|null;durationMinutes:number|null;source?:DraftSource;proposalSourceUrl?:string}[]}[];pendingPhotos:[]};
export function textLength(value:string){return Array.from(value).length;}
function placeFields(value:unknown):{placeId?:string}{
 return uuid(value)?{placeId:value.toLowerCase()}:{};
}
function proposalFields(value:unknown):Pick<GuestTrip,'proposal'>{
 if(!value||typeof value!=='object'||Array.isArray(value))return{};
 const row=value as {origin?:unknown;summary?:unknown;city?:unknown};
 if(row.origin!=='assistant-proposal')return{};
 try{
  const parsed=parseAgentDraft({version:1,kind:'trip',title:'Proposal',city:row.city,summary:row.summary,stops:[{name:'Stop',note:'Note'}]});
  return{proposal:{origin:'assistant-proposal',summary:parsed.summary,city:parsed.city}};
 }catch{return{}}
}
function proposalSourceUrlFields(value:unknown):{proposalSourceUrl?:string}{
 if(typeof value!=='string')return{};
 try{
  const sourceUrl=parseAgentDraft({version:1,kind:'trip',title:'Proposal',city:'City',summary:'Summary',stops:[{name:'Stop',note:'Note',sourceUrl:value}]}).stops[0].sourceUrl;
  return sourceUrl?{proposalSourceUrl:sourceUrl}:{};
 }catch{return{}}
}
function sanitizedProposalDays(days:unknown,manual:boolean):unknown{
 if(!Array.isArray(days))return days;
 return days.map(day=>{
  if(!day||typeof day!=='object'||Array.isArray(day))return day;
  const record=day as Record<string,unknown>;
  if(!Array.isArray(record.stops))return day;
  const stops=record.stops.map(stop=>{
   if(!stop||typeof stop!=='object'||Array.isArray(stop))return stop;
   const {proposalSourceUrl,...rest}=stop as Record<string,unknown>;
   return manual?{...rest,...proposalSourceUrlFields(proposalSourceUrl)}:rest;
  });
  return{...record,stops};
 });
}
export function guideDraft(guide:GuideSnapshot,id:string,ownerId:string,timezone:string):GuestTrip{return{id,ownerId,purpose:'personal',title:guide.title,timezone,startDate:null,source:{guideId:guide.id,version:guide.version},pendingPhotos:[],days:guide.days.map(day=>({offset:day.offset,title:day.title,stops:day.stops.map(stop=>({title:stop.title,...placeFields(stop.placeId),travellerNote:'',startMinuteOfDay:stop.startMinuteOfDay,durationMinutes:stop.durationMinutes,source:{guideId:guide.id,version:guide.version}}))}))}}

export function presentationLocaleFields(value:unknown):Pick<GuestTrip,'presentationLocale'>{
 return value==='ja'?{presentationLocale:'ja'}:{};
}

export function guideContextFields(value:unknown):Pick<GuestTrip,'guideContext'>{
 if(!value||typeof value!=='object'||Array.isArray(value))return{};
 const keys=Object.keys(value);
 if(keys.length!==2||!keys.includes('cityId')||!keys.includes('destinationId'))return{};
 const {cityId,destinationId}=value as Record<string,unknown>;
 if(typeof cityId!=='string'||!/^Q[1-9][0-9]{0,10}$/.test(cityId)||!uuid(destinationId))return{};
 return{guideContext:{cityId,destinationId:destinationId.toLowerCase()}};
}

/** The destination link and the selected context must agree. */
export function tripIntentDraftFields(value:unknown, destinationId:unknown):Pick<GuestTrip,'tripIntent'|'destinationId'> {
 const tripIntent=readTripIntentContext(value);
 if(!tripIntent)return{};
 if(tripIntent.destinationId&&tripIntent.destinationId===destinationId)return{tripIntent,destinationId:tripIntent.destinationId};
 return{tripIntent:{...tripIntent,destinationId:null}};
}

// Device records are untrusted. A source tag identifies a local copy only;
// account import still removes these claims and verifies attribution on server.
export function restorableDeviceDrafts(input:unknown):GuestTrip[]{
 if(!Array.isArray(input))return[];
 return input.flatMap(value=>{
  try{
   if(!value||typeof value!=='object')return[];
   const row=value as GuestTrip;
   const guideFields=guideContextFields(row.guideContext);
   const manual=row.origin==='manual';
   const proposal=manual?proposalFields(row.proposal):{};
   const deviceRecord={...row,proposal:proposal.proposal,days:sanitizedProposalDays(row.days,manual),guideContext:guideFields.guideContext,presentationLocale:presentationLocaleFields(row.presentationLocale).presentationLocale};
   // Up to 200 notes of 4,000 characters (including Unicode) may exceed the
   // account import limit. Bound device records separately, including extras.
   if(new TextEncoder().encode(JSON.stringify(deviceRecord)).length>4*1024*1024)return[];
   if(typeof row.id!=='string'||! /^[\w-]{1,100}$/.test(row.id)||typeof row.ownerId!=='string'||! /^guest-[\w-]{1,94}$/.test(row.ownerId)||row.purpose!=='personal'||!Array.isArray(row.pendingPhotos)||row.pendingPhotos.length)return[];
   if(row.origin!==undefined&&!manual||!manual&&row.startDate!==null)return[];
   if(manual&&(row.source!==undefined||row.startDate!==null&&typeof row.startDate!=='string'||tripScheduleIssue(row.timezone,row.startDate)))return[];
   const text=(value:unknown,max:number,required=false)=>{if(typeof value!=='string'||textLength(value)>max||(required&&!value.trim()))throw new Error('text');return value;};
   if(!Array.isArray(row.days)||row.days.length<1||row.days.length>30)return[];
   const source=(tag:DraftSource)=>{
    if(!tag||typeof tag.guideId!=='string'||! /^[\w-]{1,100}$/.test(tag.guideId)||!Number.isSafeInteger(tag.version)||tag.version<1)throw new Error('source');
    return{guideId:tag.guideId,version:tag.version};
   };
   let root=row.source===undefined?undefined:source(row.source),count=0;
   const days=row.days.map(day=>{
    if(!day||!Number.isInteger(day.offset)||day.offset<0||day.offset>364||!Array.isArray(day.stops)||day.stops.length>50)throw new Error('day');
    return{offset:day.offset,title:text(day.title,200),stops:day.stops.map(stop=>{
     if(!stop||++count>200)throw new Error('stop');
     if(manual&&stop.source!==undefined)throw new Error('mixed_source');
     const tag=manual?undefined:source(stop.source!);root??=tag;
     if(tag&&(tag.guideId!==root?.guideId||tag.version!==root?.version))throw new Error('mixed_source');
     const start=stop.startMinuteOfDay,duration=stop.durationMinutes;
     if(start!==null&&(!Number.isInteger(start)||start<0||start>1439)||duration!==null&&(!Number.isInteger(duration)||duration<1||duration>1440))throw new Error('time');
     return{title:text(stop.title,200),...placeFields(stop.placeId),travellerNote:text(stop.travellerNote,4000),startMinuteOfDay:start,durationMinutes:duration,...tag?{source:tag}:{},...manual?proposalSourceUrlFields(stop.proposalSourceUrl):{}};
    })};
   });
   if(!manual&&!root)return[];
   return[{id:row.id,ownerId:row.ownerId,purpose:'personal' as const,...manual?{origin:'manual' as const,...tripIntentDraftFields(row.tripIntent,row.destinationId),...guideFields,...presentationLocaleFields(row.presentationLocale),...proposal}:{},title:text(row.title,200,true),timezone:text(row.timezone,80,true),startDate:manual?(row.startDate||null):null,...root?{source:root}:{},days,pendingPhotos:[] as []}];
  }catch{return[]}
 });
}
export function restorableGuideDrafts(input:unknown,guideId:string):GuestTrip[]{return restorableDeviceDrafts(input).filter(row=>row.source?.guideId===guideId);}
function open():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{const r=indexedDB.open('kinnso_guest_drafts_v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('trips',{keyPath:'id'});r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(new Error('Device draft storage is unavailable. Keep this tab open.'))})}
export async function saveGuestTrip(trip:GuestTrip,signal?:AbortSignal){
 signal?.throwIfAborted();
 const recoverable=restorableDeviceDrafts([trip])[0];if(!recoverable)throw new Error('Device draft is outside the supported editor limits. Original copy is kept.');
 const db=await open();
 try{
  signal?.throwIfAborted();
  await new Promise<void>((resolve,reject)=>{
   const tx=db.transaction('trips','readwrite');
   const abort=()=>{try{tx.abort();}catch{/* Already completed; the caller still checks its scope. */}};
   const clean=()=>signal?.removeEventListener('abort',abort);
   tx.oncomplete=()=>{clean();resolve();};
   tx.onerror=()=>{clean();reject(tx.error);};
   tx.onabort=()=>{clean();reject(signal?.aborted?new DOMException('Device save aborted.','AbortError'):tx.error);};
   signal?.addEventListener('abort',abort,{once:true});
   if(signal?.aborted){abort();return;}
   try{tx.objectStore('trips').put(recoverable);}catch(error){abort();clean();reject(error);}
  });
 }finally{db.close();}
}
export async function readGuestTrips():Promise<GuestTrip[]>{const db=await open();try{return await new Promise((resolve,reject)=>{const request=db.transaction('trips').objectStore('trips').getAll();request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)})}finally{db.close()}}
export async function deleteGuestTrip(id:string,ownerId:string):Promise<void>{
 if(!/^[\w-]{1,100}$/.test(id)||!/^guest-[\w-]{1,94}$/.test(ownerId))throw new Error('Invalid device identity.');
 const db=await open();try{await new Promise<void>((resolve,reject)=>{
  const tx=db.transaction('trips','readwrite'),store=tx.objectStore('trips'),get=store.get(id);let mismatch=false;
  get.onsuccess=()=>{const row=get.result;if(!row||row.id!==id||row.ownerId!==ownerId||row.purpose!=='personal'){mismatch=true;tx.abort();return;}store.delete(id);};
  tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(mismatch?new Error('Device identity changed. Original copy is kept.'):tx.error);
 })}finally{db.close()}
}
