'use client';
import {useEffect,useRef,useState} from 'react';
import {DistrictSheet} from '../../lib/walks/DistrictSheet';
import {districts,type District,type DistrictDay,type DistrictWalk} from '../../lib/walks/district-day';
import {useApp} from './ui';

type Options={walks:DistrictWalk[];editions:{id:string;market:District;title:string}[]};
export function DistrictEditor(){
 const {t}=useApp(); const [options,setOptions]=useState<Options|null>(null),[market,setMarket]=useState<District>('west-kowloon');
 const [first,setFirst]=useState(''),[second,setSecond]=useState(''),[review,setReview]=useState<DistrictDay|null>(null),[pending,setPending]=useState(false),[message,setMessage]=useState('');
 const lock=useRef(false),intent=useRef<{key:string;id:string}|null>(null);
 const choices=options?.walks.filter(w=>w.locale===districts[market])??[];
 const a=choices.find(w=>w.publicationId===first),b=choices.find(w=>w.publicationId===second);
 async function load(){const r=await fetch('/api/ops/district-days',{cache:'no-store'});const body=await r.json();if(!r.ok)throw Error(body.code);setOptions(body.data);}
 useEffect(()=>{void load().catch(()=>setMessage(t('Could not load district editions.','未能載入地區版本。')));},[]);
 async function command(action:'preview'|'publish'|'suspend',editionId:string,input?:object){
   if(lock.current)return;lock.current=true;setPending(true);setMessage('');
   try{const r=await fetch('/api/ops/district-days',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({editionId,action,input})});
     const body=await r.json();if(!r.ok)throw Error(body.code);
     if(action==='preview')setReview(body.data);else{setReview(null);intent.current=null;await load();setMessage(action==='publish'?t('District day published.','已發布地區行程。'):t('District day suspended.','已暫停地區行程。'));}
   }catch(e){setMessage(e instanceof Error?e.message:'UNAVAILABLE');}finally{lock.current=false;setPending(false);}
 }
 return <section className="district-editor" aria-label="District days"><h3>{t('District days','地區一日遊')}</h3>
   <label>{t('District','地區')}<select aria-label={t('District','地區')} value={market} onChange={e=>{setMarket(e.target.value as District);setFirst('');setSecond('');setReview(null);}}><option value="west-kowloon">West Kowloon</option><option value="xinyi">Xinyi</option></select></label>
   {[{name:t('First walk','第一條路線'),value:first,change:setFirst},{name:t('Second walk','第二條路線'),value:second,change:setSecond}].map(({name,value,change})=><label key={name}>{name}<select aria-label={name} value={value} onChange={e=>{change(e.target.value);setReview(null);}}><option value="">—</option>{choices.map(w=><option key={w.publicationId} value={w.publicationId}>{w.title}</option>)}</select></label>)}
   {a&&b&&a!==b&&<form key={first+second} onChange={()=>setReview(null)} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);const v=(k:string)=>String(f.get(k)??'').trim();
     const input={market,firstId:first,secondId:second,title:v('title'),evidence:v('evidence'),connection:{from:a.stops[2].walkStopId,to:b.stops[0].walkStopId,minutes:Number(f.get('minutes')),directions:v('directions'),arrival:v('arrival'),access:v('access'),checkedOn:v('checkedOn')}};
     const key=JSON.stringify(input);if(intent.current?.key!==key)intent.current={key,id:crypto.randomUUID()};void command('preview',intent.current.id,input);}}>
     <p>{a.stops[2].name} → {b.stops[0].name}</p>
     <fieldset disabled={pending}><label>{t('Day title','行程名稱')}<input name="title" required maxLength={180}/></label>
     <label>{t('Connection walking minutes','接駁步行分鐘')}<input name="minutes" type="number" min={1} max={999} required/></label>
     <label>{t('Connection directions','接駁指引')}<textarea name="directions" maxLength={1000} required/></label>
     <label>{t('Arrival landmark','抵達地標')}<input name="arrival" maxLength={240} required/></label>
     <label>{t('Access conditions','通行情況')}<input name="access" maxLength={500} required/></label>
     <label>{t('Connection checked on','接駁核對日期')}<input name="checkedOn" type="date" required/></label>
     <label>{t('Private scouting reference','私人實地記錄')}<input name="evidence" maxLength={1000} required/></label>
     <button className="k-btn" type="submit">{t('Preview district day','預覽地區行程')}</button></fieldset></form>}
   {review&&<><DistrictSheet day={review}/><button className="k-btn" disabled={pending} onClick={()=>void command('publish',review.id)}>{t('Publish reviewed day','發布核對版本')}</button></>}
   {options?.editions.filter(e=>e.market===market).map(e=><p key={e.id}>{e.title} <button disabled={pending} className="k-btn" onClick={()=>void command('suspend',e.id)}>{t('Suspend day','暫停行程')}</button></p>)}
   {message&&<p role="status">{message}</p>}</section>;
}
