'use client';
import {recordDeviceTripSaved} from '../../lib/journey-flow/client';
import Link from 'next/link';
import {type ReactNode,useId,useEffect,useRef,useState} from 'react';
import {useApp,Modal} from '../travel/ui';
import {GuestPlanner} from '../travel/GuestPlanner';
import {useUnsavedDraftGuard} from '../travel/UnsavedDraftGuard';
import {readGuestTrips,saveGuestTrip,presentationLocaleFields,textLength,type GuestTrip} from '../../lib/trips/guest-drafts';
import {subscribeAccountInvalidation} from '../../lib/trips/local-drafts';
import {manualTripDetailsIssue,prepareManualTripDraft} from '../../lib/studio/manual-trip';
import {reviewStarterTripSave} from '../../lib/studio/starter-trip-save';
import type {StarterTripPreview} from '../../lib/studio/starter-trip';
import {travellerCopy,travellerLanguage} from '../../lib/studio/traveller-copy';
import {plannerTimezone} from '../../lib/studio/planner-timezone';
import {tripScheduleIssue} from '../../lib/trips/input-validation';
import {sameValue} from '../../lib/studio/contracts';
import type {TripIntentContext} from '../../lib/journey-flow/contracts';

type Props={actorId:string|null;initialNote:string;tripIntent?:TripIntentContext;starterPreview?:StarterTripPreview;starterPresentationLocale?:'ja';starterUnavailable?:boolean;proposalDraft?:GuestTrip;proposalMissing?:boolean};
type FormDay={key:string;title:string;stops:string};
const errors:Record<string,readonly[string,string]>={
 TITLE:['Enter a trip title of up to 200 characters.','請填寫二百字以內的行程標題。'],
 DAY_TITLE:['Enter a day title of up to 200 characters.','請填寫二百字以內的當日標題。'],
 DATE:['Choose a valid calendar date.','請選擇有效的日期。'],
 TIMEZONE:['Choose a valid time zone, such as Asia/Hong_Kong.','請填寫有效時區，例如 Asia/Hong_Kong。'],
 DAYS:['Use one to thirty days.','請安排一至三十天行程。'],
 STOPS:['Enter one to twenty stops per day, each up to 200 characters.','每天請填寫一至二十個站點，每個不超過二百字。'],
 TOTAL_STOPS:['Keep the itinerary within 200 stops in total.','整份行程最多可有二百個站點。'],
 NOTE:['Keep the trip note within 4,000 characters. Your full text is still here.','行程筆記上限為四千字，完整原文仍保留於此。'],
};

export function TripDraftHandoff(props:Props){
 return <AccountTripDraftHandoff key={props.actorId??'guest'} {...props}/>;
}
function AccountTripDraftHandoff({actorId,initialNote,tripIntent,starterPreview,starterPresentationLocale,starterUnavailable,proposalDraft,proposalMissing}:Props){
 const {t:accountCopy,href,locale}=useApp(),[saved,setSaved]=useState<GuestTrip|null>(null),[valid,setValid]=useState(true);
 const language=travellerLanguage(locale,(starterPreview?.locale??starterPresentationLocale)==='ja'?'ja':undefined),t=travellerCopy(accountCopy,language);
 useEffect(()=>subscribeAccountInvalidation(next=>{if(next!==actorId){setSaved(null);setValid(false);}}),[actorId]);
 if(!valid)return <p role="alert">{t('Your account changed. Start a new task.','帳戶已變更，請重新開始任務。')}</p>;
 if(proposalMissing)return <aside className="cs-card cs-trip-handoff" role="status" aria-label={t('Proposal reopen hint','重新開啟提案提示')}>
  <p>{t('Reopen the proposal from Connect your AI or the private inbox.','請從「連接你的 AI 助手」或私人收件箱重新開啟這份提案。')}</p>
  <p><Link href={href('connect-ai')}>{t('Connect your AI','連接你的 AI 助手')}</Link></p>
 </aside>;
 const returnLink=<Link className="k-btn" href={href('trips')}>{t('View saved device trips','查看已保存的裝置行程')}</Link>;
 return <section className="cs-card cs-trip-handoff" lang={language==='ja'?'ja':undefined}>
  <h1>{t('Plan my trip','規劃我的行程')}</h1>
  <div className="cs-planner-return"><Link href={href('trips')}>{t('Saved device trips','已儲存的裝置行程')}</Link></div>
  {saved?<>
   <GuestPlanner focusHeading initialDraft={saved} actorId={actorId} onSaved={setSaved} onDeleted={()=>setSaved(null)}/>
   <div className="cs-actions">{returnLink}</div>
  </>:proposalDraft?<ProposalTripDraft returnLink={returnLink} actorId={actorId} proposalDraft={proposalDraft} onSaved={setSaved}/>:<>
   {starterUnavailable&&<p role="status">{t('This route is unavailable. You can start an empty itinerary below.','此路線暫時未能提供。你可以在下方建立空白行程。')}</p>}
   <TripDraftForm returnLink={returnLink} actorId={actorId} initialNote={initialNote} tripIntent={tripIntent} starterPreview={starterPreview} starterPresentationLocale={starterPresentationLocale} onSaved={setSaved}/>
  </>}
 </section>;
}

function ProposalTripDraft({returnLink,actorId,proposalDraft,onSaved}:{returnLink:ReactNode;actorId:string|null;proposalDraft:GuestTrip;onSaved:(trip:GuestTrip)=>void}){
 const {t:accountCopy,locale,journeyFlowEnabled=true}=useApp();
 const language=travellerLanguage(locale),t=travellerCopy(accountCopy,language);
 const [draft,setDraft]=useState(()=>structuredClone(proposalDraft));
 const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[edited,setEdited]=useState(false);
 const controller=useRef<AbortController|null>(null),locked=useRef(false);
 const warningId=useId();
 useEffect(()=>{
  const off=subscribeAccountInvalidation(next=>{if(next!==actorId)controller.current?.abort();});
  return()=>{controller.current?.abort();off();};
 },[actorId]);
 function change(next:GuestTrip){if(locked.current)return;setDraft(next);setEdited(true);setConfirmed(false);setError('');}
 function editStop(index:number,patch:Partial<Pick<GuestTrip['days'][number]['stops'][number],'title'|'travellerNote'>>){
  if((patch.title!==undefined&&textLength(patch.title)>200)||(patch.travellerNote!==undefined&&textLength(patch.travellerNote)>4000))return;
  change({...draft,days:draft.days.map((day,dayIndex)=>dayIndex===0?{...day,stops:day.stops.map((item,stopIndex)=>stopIndex===index?{...item,...patch}:item)}:day)});
 }
 async function save():Promise<boolean>{
  if(locked.current)return false;
  if(!confirmed){setError(t('Review the itinerary and confirm device storage before saving.','請先核對行程並確認保存至此裝置。'));return false;}
  const issue=manualTripDetailsIssue(draft);
  if(issue){const message=errors[issue];setError(message?t(...message):t('Check the trip details. Your edits are kept.','請核對行程資料，你的修改已保留。'));return false;}
  const request=new AbortController();controller.current=request;locked.current=true;setBusy(true);setError('');
  const active=()=>!request.signal.aborted&&controller.current===request;
  try{
   await saveGuestTrip(draft,request.signal);
   if(!active())return false;
   const rows=await readGuestTrips();if(!active())return false;
   const copy=rows.find(row=>row.id===draft.id&&row.ownerId===draft.ownerId);
   if(!sameValue(copy,draft))throw Error('READBACK');
   if(copy?.tripIntent&&journeyFlowEnabled)void recordDeviceTripSaved(copy.tripIntent,copy.id,journeyFlowEnabled);
   onSaved(copy!);return true;
  }catch{
   if(active())setError(t('Could not confirm the device save. Your input is kept; retry saves the same copy.','未能確認裝置保存結果。輸入已保留，重試會沿用同一副本。'));
   return false;
  }finally{if(active()){locked.current=false;setBusy(false);}}
 }
 useUnsavedDraftGuard({dirty:edited,busy,scopeKey:(actorId??'guest')+':'+draft.id,saveLatest:save});
 return <>
  <section className="cs-starter-summary" aria-label={t('Imported proposal','已匯入的提案')}>
   <h2><bdi dir="auto">{draft.title}</bdi></h2>
   {draft.proposal&&<p><bdi dir="auto">{draft.proposal.city}</bdi></p>}
   {draft.proposal&&<p><bdi dir="auto">{draft.proposal.summary}</bdi></p>}
   <p>{t('This itinerary is not saved.','此行程尚未保存。')}</p>
   <ol>{draft.days[0].stops.map((stop,index)=><li key={index}>
    <label>{t('Stop title','站點名稱')}<input value={stop.title} disabled={busy} onChange={event=>editStop(index,{title:event.target.value})}/></label>
    <label>{t('Private note','私人筆記')}<textarea rows={3} value={stop.travellerNote} disabled={busy} onChange={event=>editStop(index,{travellerNote:event.target.value})}/></label>
    {stop.proposalSourceUrl&&<p><a href={stop.proposalSourceUrl} target="_blank" rel="noopener noreferrer">{t('Unverified assistant reference','未經核實的助手參考')}</a></p>}
   </li>)}</ol>
  </section>
  <form onSubmit={event=>event.preventDefault()}>
   <fieldset disabled={busy}>
    <div className="cs-trip-fields">
     <label>{t('Trip title','行程標題')}<input value={draft.title} onChange={event=>{if(textLength(event.target.value)<=200)change({...draft,title:event.target.value});}}/></label>
     <label>{t('Start date (optional)','開始日期（可選）')}<input type="date" value={draft.startDate??''} onChange={event=>change({...draft,startDate:event.target.value||null})}/></label>
     <label>{t('Time zone','時區')}<input value={draft.timezone} maxLength={80} onChange={event=>change({...draft,timezone:event.target.value})}/></label>
    </div>
   </fieldset>
  </form>
  <section className="cs-save-panel">
   <p id={warningId}>{t('Anyone using this browser can open device drafts. Account import is a separate confirmation.','此瀏覽器的使用者均可開啟裝置草稿。匯入帳戶需要另行確認。')}</p>
   <label><input aria-describedby={warningId} type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>{t('I want to save this itinerary and its notes on this device.','我確認將此行程及筆記保存於這部裝置。')}</label>
   <div className="cs-actions">
    <button className="k-btn primary" disabled={busy||!confirmed} onClick={()=>void save()}>{busy?t('Saving device draft…','正在保存裝置草稿…'):t('Save itinerary on this device','保存行程至此裝置')}</button>
    {returnLink}
   </div>
  </section>
  {error&&<p className="cs-error" role="alert">{error}</p>}
 </>;
}

function TripDraftForm({returnLink,actorId,initialNote,tripIntent,starterPreview,starterPresentationLocale,onSaved}:Props&{returnLink:ReactNode;onSaved:(trip:GuestTrip)=>void}){
 const {t:accountCopy,locale,journeyFlowEnabled=true}=useApp();
 const language=travellerLanguage(locale,(starterPreview?.locale??starterPresentationLocale)==='ja'?'ja':undefined),t=travellerCopy(accountCopy,language);
 const [identity]=useState(()=>({id:crypto.randomUUID(),ownerId:'guest-'+crypto.randomUUID()}));
 const destinationTimezone=starterPreview?.timezone??'';
 const [title,setTitle]=useState(starterPreview?.title??''),[timezone,setTimezone]=useState(()=>plannerTimezone(destinationTimezone,'UTC')),[date,setDate]=useState(''),[note,setNote]=useState(initialNote);
 const [days,setDays]=useState<FormDay[]>(()=>[{key:crypto.randomUUID(),title:starterPreview?.dayTitle??t('Day 1','第 1 天'),stops:starterPreview?.stops.map(stop=>stop.title).join('\n')??''}]);
 const [removeKey,setRemoveKey]=useState<string|null>(null);
 const [preview,setPreview]=useState<GuestTrip|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[edited,setEdited]=useState(false);
 const controller=useRef<AbortController|null>(null),locked=useRef(false);
 const timezoneEdited=useRef(false);
 useEffect(()=>{
  if(timezoneEdited.current||tripScheduleIssue(destinationTimezone,null)===null)return;
  setTimezone(plannerTimezone('',Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'));
 },[destinationTimezone]);
 useEffect(()=>{
  const off=subscribeAccountInvalidation(next=>{if(next!==actorId)controller.current?.abort();});
  return()=>{controller.current?.abort();off();};
 },[actorId]);
 function change(){setEdited(true);setPreview(null);setConfirmed(false);setError('');}
 function editDay(key:string,field:'title'|'stops',value:string){
  if(locked.current)return;
  if((field==='title'&&textLength(value)>200)||(field==='stops'&&textLength(value)>4020))return;
  setDays(current=>current.map(day=>day.key===key?{...day,[field]:value}:day));change();
 }
 function addDay(){
  if(locked.current||days.length>=30)return;
  const key=crypto.randomUUID();
  setDays(current=>current.length>=30?current:[...current,{key,title:t(`Day ${current.length+1}`,`第 ${current.length+1} 天`,`${current.length+1}日目`),stops:''}]);change();
 }
 function moveDay(key:string,direction:-1|1){
  if(locked.current)return;
  setDays(current=>{
   const from=current.findIndex(day=>day.key===key),to=from+direction;
   if(from<0||to<0||to>=current.length)return current;
   const next=[...current];[next[from],next[to]]=[next[to],next[from]];return next;
  });change();
 }
 function removeDay(){
  if(locked.current||days.length<2||!removeKey)return;
  setDays(current=>current.length<2?current:current.filter(day=>day.key!==removeKey));setRemoveKey(null);change();
 }
 function review(){
  if(locked.current)return;
  setError('');setConfirmed(false);setPreview(null);
  try{setPreview({...prepareManualTripDraft({title,timezone,startDate:date,days:days.map(day=>({title:day.title,stops:day.stops.split('\n').map(value=>value.trim()).filter(Boolean)})),note,tripIntent,destinationId:tripIntent?.destinationId},identity),...presentationLocaleFields(language)});}
  catch(error){const key=error instanceof Error?error.message:'';const message=errors[key];setError(message?t(...message):t('Check the itinerary details. Your input is kept.','請核對行程資料，你的輸入已保留。'));}
 }
 async function save():Promise<boolean>{
  if(locked.current)return false;
  if((!preview&&!starterPreview)||!confirmed){setError(t('Review the itinerary and confirm device storage before saving.','請先核對行程並確認保存至此裝置。'));return false;}
  const request=new AbortController();controller.current=request;locked.current=true;setBusy(true);setError('');
  const active=()=>!request.signal.aborted&&controller.current===request;
  try{
   let draft=preview;
   if(starterPreview){
    const result=await reviewStarterTripSave(starterPreview,{
     title,dayTitle:days[0].title,stops:days[0].stops.split('\n').map(value=>value.trim()).filter(Boolean),
     note,timezone,startDate:date,identity
    },(url,options)=>fetch(url,{...options,signal:request.signal}));
    if(!active())return false;
    if(!result.ok){
     setError(result.code==='route_needs_review'
      ?t('This route needs review. Your edits are still here, and nothing was saved.','此路線需要再核對。你的修改仍在此頁，尚未保存。')
      :result.code==='unavailable'
      ?t('The route could not be checked. Your edits are still here, and nothing was saved.','暫時未能核對路線。你的修改仍在此頁，尚未保存。')
      :t('Check the itinerary details. Your input is kept.','請核對行程資料，你的輸入已保留。'));
     return false;
    }
    draft=result.draft;
   }
   if(!draft)return false;
   await saveGuestTrip(draft,request.signal);
   if(!active())return false;
   const rows=await readGuestTrips();if(!active())return false;
   const copy=rows.find(row=>row.id===draft.id&&row.ownerId===draft.ownerId);
   if(!sameValue(copy,draft))throw Error('READBACK');
   if(copy?.tripIntent&&journeyFlowEnabled)void recordDeviceTripSaved(copy.tripIntent,copy.id,journeyFlowEnabled);
   onSaved(copy!);return true;
  }catch{
   if(active())setError(t('Could not confirm the device save. Your input is kept; retry saves the same copy.','未能確認裝置保存結果。輸入已保留，重試會沿用同一副本。'));
   return false;
  }finally{if(active()){locked.current=false;setBusy(false);}}
 }
 useUnsavedDraftGuard({dirty:edited||!!note,busy,presentationLocale:language==='ja'?'ja':undefined,scopeKey:(actorId??'guest')+':'+identity.id,saveLatest:save});
 const removeTarget=days.find(day=>day.key===removeKey);
 const warningId=useId();
 const dayFields=<>
    <p className="cs-note">{starterPreview?t('Use up to 20 stops for the first day.','首天最多可填寫二十個站點。'):t('Up to 30 days, 20 stops per day and 200 stops in total.','最多三十天，每天二十個站點，整份行程合共二百個站點。')}</p>
    {days.map((day,index)=><fieldset className="cs-trip-day" key={day.key}>
     <legend>{t(`Day ${index+1}`,`第 ${index+1} 天`,`${index+1}日目`)}</legend>
     <label>{t('Day title','當日標題')}<input value={day.title} onChange={event=>editDay(day.key,'title',event.target.value)}/></label>
     <label>{t('Stops, one per line','站點，每行一個')}<textarea rows={5} value={day.stops} onChange={event=>editDay(day.key,'stops',event.target.value)}/></label>
     {!starterPreview&&<div className="cs-actions">
      <button className="k-btn" type="button" disabled={index===0} onClick={()=>moveDay(day.key,-1)}>{t('Move day earlier','提前一天')}</button>
      <button className="k-btn" type="button" disabled={index===days.length-1} onClick={()=>moveDay(day.key,1)}>{t('Move day later','延後一天')}</button>
      <button className="k-btn" type="button" disabled={days.length===1} onClick={()=>setRemoveKey(day.key)}>{t('Remove day','移除此日')}</button>
     </div>}
    </fieldset>)}
    {!starterPreview&&<button className="k-btn" type="button" disabled={days.length>=30} onClick={addDay}>{t('Add day','加入一天')}</button>}
 </>;
 return <>
  {starterPreview&&<section className="cs-starter-summary" aria-label={t('Reviewed route','已核對路線')}>
   <h2>{starterPreview.title}</h2>
   <p>{starterPreview.city}</p>
   <div className="cs-route-lists">
    <div>
     <h3>{t('Reviewed stops','已核對站點')}</h3>
     <ol>{starterPreview.stops.map(stop=><li key={stop.url}><a href={stop.url} target="_blank" rel="noopener noreferrer">{stop.title}</a></li>)}</ol>
    </div>
    {starterPreview.directions.length>0&&<div>
     <h3>{t('Directions','交通指引')}</h3>
     <ul aria-label={t('Directions','交通指引')}>{starterPreview.directions.map(direction=><li key={direction}>{direction}</li>)}</ul>
     <p>{t('Directions are separate from your itinerary stops.','交通指引與行程站點分開顯示。')}</p>
    </div>}
   </div>
   <p className="cs-route-source">{t('Source','資料來源')}{' '}
    <a href={starterPreview.articleUrl} target="_blank" rel="noopener noreferrer"
     aria-label={starterPreview.articleTitle+' '+t('Opens in a new tab','在新分頁開啟')}>{starterPreview.articleTitle}</a>
   </p>
   <p>{t('Opening this route saves nothing. Edit your itinerary and confirm to save it on this device.','開啟此路線不會保存任何資料。修改行程並確認後才會保存至此裝置。')}</p>
  </section>}
  <form onSubmit={event=>{event.preventDefault();if(!starterPreview)review();}}>
   <fieldset disabled={busy}>
    <div className="cs-trip-fields">
     <label>{t('Trip title','行程標題')}<input value={title} onChange={event=>{if(textLength(event.target.value)<=200){setTitle(event.target.value);change();}}}/></label>
     <label>{t('Start date (optional)','開始日期（可選）')}<input type="date" value={date} onChange={event=>{setDate(event.target.value);change();}}/></label>
     <label>{t('Time zone','時區')}<input value={timezone} maxLength={80} onChange={event=>{timezoneEdited.current=true;setTimezone(event.target.value);change();}}/></label>
    </div>
    {starterPreview?<details className="cs-route-adjustments">
     <summary>{t('Adjust route and stop names (optional)','調整路線及站點名稱（可選）')}</summary>
     {dayFields}
    </details>:dayFields}
    <label>{t('Trip note (optional)','行程筆記（可選）')}<textarea rows={4} value={note} onChange={event=>{if(textLength(event.target.value)<=4000){setNote(event.target.value);change();}}}/></label>
    {starterPreview?<p className="cs-note">{t('The source credit will precede your note and counts towards the 4,000-character limit.','資料來源會附於筆記開首，並計入四千字上限。')}</p>:<button className="k-btn primary" type="submit">{t('Review itinerary','檢視行程')}</button>}
   </fieldset>
  </form>
  {(preview||starterPreview)&&<section className="cs-brief-preview" aria-label={t('Itinerary preview','行程預覽')}>
   {preview&&<>
   <h2>{preview.title}</h2><p>{preview.startDate??t('Date not set','日期未定')} · {preview.timezone}</p>
   {preview.days.map(day=><section key={day.offset}><h3>{day.title}</h3><ol>{day.stops.map((stop,index)=><li key={index}>{stop.title}</li>)}</ol></section>)}
   {preview.days[0].stops[0].travellerNote&&<blockquote className="cs-trip-note">{preview.days[0].stops[0].travellerNote}</blockquote>}
   </>}
   <p>{t('Times are not scheduled. The note is attached to the first stop of the first day.','時間尚未安排，筆記會附於第一天的首個站點。')}</p>
   <section className="cs-save-panel">
    <p id={warningId}>{t('Anyone using this browser can open device drafts. Account import is a separate confirmation.','此瀏覽器的使用者均可開啟裝置草稿。匯入帳戶需要另行確認。')}</p>
    <label><input aria-describedby={warningId} type="checkbox" checked={confirmed} disabled={busy} onChange={event=>setConfirmed(event.target.checked)}/>{t('I want to save this itinerary and its notes on this device.','我確認將此行程及筆記保存於這部裝置。')}</label>
    <div className="cs-actions">
     <button className="k-btn primary" disabled={busy||!confirmed} onClick={()=>void save()}>{busy?t('Saving device draft…','正在保存裝置草稿…'):t('Save itinerary on this device','保存行程至此裝置')}</button>
     {returnLink}
    </div>
   </section>
  </section>}
  {error&&<p className="cs-error" role="alert">{error}</p>}
  {removeTarget&&<Modal lang={language==='ja'?'ja':undefined} title={t('Remove this day?','移除此日？')} onClose={()=>{if(!busy)setRemoveKey(null);}}><div className="k-modal-body">
   <p>{removeTarget.title}</p><p>{t('This removes the day and its stops from this unsaved itinerary.','這會從尚未保存的行程中移除此日及所有站點。')}</p>
   <div className="cs-actions"><button className="k-btn" disabled={busy} onClick={()=>setRemoveKey(null)}>{t('Keep day','保留此日')}</button><button className="k-btn" disabled={busy} onClick={removeDay}>{t('Remove day','移除此日')}</button></div>
  </div></Modal>}
 </>;
}
