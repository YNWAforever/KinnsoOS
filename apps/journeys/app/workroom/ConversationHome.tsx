'use client';
import Link from 'next/link';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {useRouter,useSearchParams} from 'next/navigation';
import {useApp} from '../travel/ui';
import {suggestTemplates,templateById} from '../../lib/studio/templates';
import {stageGuestQuestion,clearGuestQuestion} from '../../lib/studio/guest-draft';
import {subscribeAccountInvalidation} from '../../lib/trips/local-drafts';
import type {TemplateId} from '../../lib/studio/contracts';
import type {StudioTripIntent} from '../../lib/journey-flow/studio-context';
import {sameTripIntentSelection} from '../../lib/journey-flow/contracts';
import {hasJourneyConsent,recordPlannerOpened,discardJourneySelection} from '../../lib/journey-flow/client';
import {TripIntentContextCard} from './TripIntentContextCard';
import {useTripIntentContext} from './useTripIntentContext';
import './workroom.css';
import './discovery.css';
const roleIcons:Record<string,string>={compass:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M16 8l-3 5-5 3 3-5Z',note:'M5 3h14v18H5Z M8 8h8M8 12h8M8 16h5',pin:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0'};
function RoleIcon({name}:{name:string}){return <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={roleIcons[name]??roleIcons.compass}/></svg>;}
type HomeProps={discoveryEnabled?:boolean;actorId?:string|null;tripIntent?:StudioTripIntent|null;tripIntentActorId?:string|null;journeyFlowEnabled?:boolean;starterTripContent?:ReactNode};
export function ConversationHome(props:HomeProps={}){
 const actorId=props.actorId??null,verifiedActor=useRef<string|null>(actorId);
 const [invalidatedActor,setInvalidatedActor]=useState<string|null>(null);
 useEffect(()=>{
  if(actorId!==null)verifiedActor.current=actorId;
  setInvalidatedActor(null);
  return subscribeAccountInvalidation(next=>{if(next!==actorId)setInvalidatedActor(actorId)});
 },[actorId]);
 const boundActor=props.tripIntentActorId===undefined?(actorId??verifiedActor.current):props.tripIntentActorId;
 const invalidated=actorId!==null&&invalidatedActor===actorId;
 const allowed=boundActor===null||(!invalidated&&actorId!==null&&boundActor===actorId);
 const tripIntent=allowed?props.tripIntent:null;
 if(props.starterTripContent)return <>{props.starterTripContent}</>;
 return <AccountConversationHome key={(actorId??'guest')+':'+(boundActor??'public')} {...props} tripIntent={tripIntent} tripIntentActorId={boundActor}/>;
}
function AccountConversationHome({discoveryEnabled=false,actorId=null,tripIntent=null,tripIntentActorId=null,journeyFlowEnabled=false}:HomeProps){
 const {t,href}=useApp(),router=useRouter(),[question,setQuestion]=useState(''),[choices,setChoices]=useState<TemplateId[]>([]);
 const textarea=useRef<HTMLTextAreaElement>(null);
 const [cleared,setCleared]=useState<StudioTripIntent|null>(null);
 const urlSelection=useTripIntentContext(useSearchParams());
 const actorMatches=tripIntentActorId===null||tripIntentActorId===actorId;
 // Use the URL only to tie the card to the current navigation. Labels and
 // destination links always come from the server-verified selection.
 const selected=actorMatches&&tripIntent&&tripIntent!==cleared&&urlSelection&&sameTripIntentSelection(tripIntent.context,urlSelection)?tripIntent:null;
 const context=selected?.retry?undefined:selected?.context;
 const starter=selected?.context.planSource==='answer'
  ? t(`Help me plan a trip.\n${selected.label}`,`請幫我規劃行程。\n${selected.label}`)
  : selected?t(`Help me plan a trip around ${selected.label}.`,`請幫我規劃以 ${selected.label} 為主的行程。`):'';
 useEffect(()=>{
  function checkFlow(){
   if(context&&journeyFlowEnabled)void recordPlannerOpened(context);
   else hasJourneyConsent(journeyFlowEnabled);
  }
  checkFlow();
  window.addEventListener('pageshow',checkFlow);
  return()=>window.removeEventListener('pageshow',checkFlow);
 },[context,journeyFlowEnabled]);
 function startWithSelection(){
  setQuestion(starter);
  setChoices([]);
  textarea.current?.focus();
 }
 function clearSelection(){
  if(context&&journeyFlowEnabled)void discardJourneySelection(context);
  clearGuestQuestion();
  setCleared(selected);
  if(question===starter)setQuestion('');
  setChoices([]);
  router.replace(href('workroom/plan'),{scroll:false});
  textarea.current?.focus();
 }
 useEffect(()=>{clearGuestQuestion();return subscribeAccountInvalidation(next=>{if(next!==actorId){clearGuestQuestion();setQuestion('');setChoices([]);}});},[actorId]);
 function stage(templateId?:TemplateId){
  const tripIntent=!templateId||templateId==='T1'?context:undefined;
  stageGuestQuestion(question,{actorId,templateId,tripIntent});
 }
 function start(id:TemplateId){stage(id);router.push(href('workroom')+'?template='+id);}
 const audiences=[{role:'traveller',label:t('Traveller','旅人'),all:t('All traveller tasks','所有旅人任務'),icon:'compass',copy:t('Make the journey yours.','走出自己的旅程。'),items:[['T1','規劃行程'],['T4','整理收藏'],['T3','分享行程']]},{role:'creator',label:t('Creator','創作者'),all:t('All creator tasks','所有創作者任務'),icon:'note',copy:t('Turn a place into a story.','把熟悉的地方寫成故事。'),items:[['C1','寫 guide'],['C2','發佈前檢查'],['C3','成效檢討']]},{role:'merchant',label:t('Merchant','商戶'),all:t('All merchant tasks','所有商戶任務'),icon:'pin',copy:t('Help travellers discover your place.','讓旅客認識你的小店。'),items:[['M1','更新資料'],['M2','處理查詢'],['M3','活動素材']]}];
 return <section className="cs-home" aria-labelledby="conversation-heading">
  <p className="cs-eyebrow">{t('Explore, plan and record your journey','探索、規劃及記錄旅程')}</p>
  <h1 id="conversation-heading">{t('Your next journey starts with a question.','下一段旅程，從一個問題開始。')}</h1>
  <p className="cs-intro">{t('A place to go, a story to tell, a little shop to share. Start here.','想去的地方、想寫的故事、想分享的小店，都可以從這裏開始。')}</p>
  {selected?.retry?<section className="cs-card cs-trip-intent">
   <h2>{selected.label}</h2>
   <p role="status">{t('We couldn’t check this place.','暫時未能核實此地點。')}</p>
   <button type="button" className="k-btn" onClick={()=>router.refresh()}>{t('Retry place check','重試核實地點')}</button>
   <button type="button" className="k-btn" onClick={clearSelection}>{t('Change destination','更改目的地')}</button>
  </section>:selected&&<TripIntentContextCard context={selected.context} label={selected.label} onStart={startWithSelection} onClear={clearSelection}/>}
  <form className="cs-question" onSubmit={event=>{event.preventDefault();if(!question.trim())return;const result=suggestTemplates(question);if(result.needsClarification)setChoices(result.ids);else start(result.ids[0]);}}>
   <label htmlFor="studio-question">{t('What would you like to work on?','想去哪裏、寫甚麼，或讓旅客找到你的店？')}</label>
   <textarea ref={textarea} id="studio-question" maxLength={8000} rows={3} value={question} onChange={event=>{setQuestion(event.target.value);setChoices([]);}} placeholder={t('Help me turn my own notes into a guide brief…','幫我把自己的散步筆記，整理成一份 guide brief…')}/>
   <div className="cs-question-actions"><div><Link href={href('workroom/documents')} onClick={()=>stage('C1')}>{t('Choose documents','選擇文件')}</Link><Link href={href('workroom/templates')} onClick={()=>stage()}>{t('Task templates','任務範本')}</Link></div><button className="k-btn primary" type="submit" disabled={!question.trim()}>{t('Start a conversation','開始聊聊')} <span aria-hidden="true">↗</span></button></div>
  </form>
  {!!choices.length&&<div className="cs-clarify" role="status"><p>{t('Which task would you like to start with?','想先完成哪一件事？')}</p>{choices.map(id=><button className="k-btn" key={id} onClick={()=>start(id)}>{t(templateById(id).en,templateById(id).title)}</button>)}</div>}
  <p className="cs-note">{t('Start with your own text. Save trip drafts on this device, or sign in to review account import.','用自己的文字開始。行程草稿可保存於此裝置；登入後可核對匯入帳戶。')}</p>
  {discoveryEnabled&&<article className="ds-home-card"><div><span className="cs-chip">新的旅程靈感 · 示例</span><h2>我的下一趟旅程</h2><p>告訴我們想去的城市，找合適的小店、優惠和創作靈感。</p></div><div><Link className="k-btn primary" href={href('workroom/discovery')}>開始旅程與優惠配對</Link><Link href={href('merchant/offer-discovery')}>商戶優惠展示</Link></div></article>}
  <div className="cs-audiences">{audiences.map(group=><article data-audience={group.role} key={group.role}><span className="cs-role-icon" aria-hidden="true"><RoleIcon name={group.icon}/></span><h2>{group.label}</h2><p>{group.copy}</p><div>{group.items.map(([id,label])=><button key={label} onClick={()=>start(id as TemplateId)}>{t(templateById(id).en,label)} <span aria-hidden="true">↗</span></button>)}</div><Link className="cs-all-tasks" href={href('workroom/templates')+'?audience='+group.role} onClick={()=>stage()}>{group.all} <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg></Link></article>)}</div>
 </section>;
}
