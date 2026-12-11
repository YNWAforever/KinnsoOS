'use client';
import {VisitorNote} from './VisitorNote';

export type ShopStop = {walkId:string; stopId:string; title:string; position:number; name:string; detail:string};
export function ShopStopPreview({stop, branchName, text, expiresAt, locale}: {
  stop:ShopStop; branchName:string; text:string; expiresAt:string|null|undefined; locale:string;
}) {
  return <article className="os-walk-sheet"><header>{stop.title}</header>
    <div className="os-branch-preview"><h4>{stop.position}. {stop.name}</h4><p>{stop.detail}</p>
    {text.trim() && expiresAt && <VisitorNote value={{branchName,note:text.trim(),expiresAt}} locale={locale}/>}</div>
  </article>;
}

export function ShopNoteFields({locale,text,until,onText,onUntil,disabled=false}: {
  locale:string; text:string; until:string; onText:(text:string)=>void; onUntil:(until:string)=>void; disabled?:boolean;
}) {
  return <fieldset disabled={disabled}><label>{locale === 'en' ? 'Visitor note' : '給旅客的消息'}<textarea maxLength={240} value={text} onChange={e=>onText(e.target.value)}/></label>
    <label>{locale === 'en' ? 'Valid until (UTC+8)' : '有效至（香港／台北時間）'}<input type="datetime-local" value={until} onChange={e=>onUntil(e.target.value)}/></label></fieldset>;
}
