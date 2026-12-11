'use client';
import {useEffect,useRef,useState} from 'react';
import {WalkOffline} from './WalkOffline';
import {walkChangeEvent,walkStorageKey} from '../../lib/walks/device-walks';
import {subscribeAccountInvalidation} from '../../lib/trips/local-drafts';

// Match a retry from another tab or device to the same account and edition.
async function dayRequestId(actor:string, edition:string) {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(`kinnso:district-trip:${actor}:${edition}`))).slice(0,16);
  bytes[6]=(bytes[6]&15)|128; bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

export function DistrictActions({editionId,href}:{editionId:string;href:string}){
 const [actor,setActor]=useState<string|null>(null),[online,setOnline]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[trip,setTrip]=useState('');
 const lock=useRef(false),epoch=useRef(0);
 useEffect(()=>{
   async function refresh(){const n=++epoch.current;setActor(null);setTrip('');setOnline(navigator.onLine);
     if(navigator.onLine)try{const r=await fetch('/api/session',{cache:'no-store'});const body=await r.json();if(r.ok&&n===epoch.current)setActor(body.data?.id??null);}catch{/* Public directions work offline. */}}
   void refresh();window.addEventListener('online',refresh);window.addEventListener('offline',refresh);window.addEventListener('pageshow',refresh);
   const stop=subscribeAccountInvalidation(()=>void refresh());return()=>{epoch.current++;stop();window.removeEventListener('online',refresh);window.removeEventListener('offline',refresh);window.removeEventListener('pageshow',refresh);};
 },[editionId]);
 function download(){try{const key=walkStorageKey(editionId);if(!localStorage.getItem(key))localStorage.setItem(key,crypto.randomUUID());window.dispatchEvent(new Event(walkChangeEvent));}catch{setMessage('未能儲存離線副本。');}}
 async function save(){
   if(!actor||lock.current)return;lock.current=true;setBusy(true);setMessage('');const n=epoch.current;
   try{const requestId=await dayRequestId(actor,editionId);
     const r=await fetch('/api/trips/district-day',{method:'POST',headers:{'Content-Type':'application/json','X-Kinnso-Intent-Actor':actor},body:JSON.stringify({editionId,requestId})});const body=await r.json();
     if(n!==epoch.current)return;if(!r.ok||!body.data?.tripId)throw Error();setTrip(body.data.tripId);download();
   }catch{if(n===epoch.current)setMessage('未能確認儲存，請重新連線後再試。');}finally{lock.current=false;setBusy(false);}
 }
 return <div className="district-actions"><div className="k-actions">
   {online&&(actor?(trip?<a className="k-btn" href={'/zh-HK/trips/'+trip}>開啟我的六站行程</a>:<button className="k-btn" disabled={busy} onClick={()=>void save()}>儲存六站至我的行程</button>):<a className="k-btn" href={'/zh-HK/sign-in?next='+encodeURIComponent(href)}>登入以儲存行程</a>)}
   <button className="k-btn" onClick={download}>儲存整日離線指引</button><button className="k-btn" onClick={()=>window.print()}>列印整日行程</button></div>
   <WalkOffline walkId={editionId} href={href}/>{message&&<p role="alert">{message}</p>}</div>;
}
