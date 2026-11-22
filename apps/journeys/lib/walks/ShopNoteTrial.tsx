'use client';
import {useState} from 'react';
import {ShopNoteFields, ShopStopPreview} from './ShopStopPreview';
import type {Walk} from './plans';

export function ShopNoteTrial({walk}: {walk:Walk}) {
  const [position, select] = useState(0), [name,setName] = useState(''), [text,setText] = useState(''), [until,setUntil] = useState('');
  const stop = walk.stops[position];
  const expiresAt = until ? new Date(until+':00+08:00').toJSON() : null;
  return <div className="k-card k-collab-card os-shop-trial">
    <p>選擇路線站點，試填分店消息。內容只在此頁預覽。</p>
    <label>路線站點<select value={position} onChange={e=>select(Number(e.target.value))}>{walk.stops.map((s,i)=><option key={s.id} value={i}>{i+1}. {s.name}</option>)}</select></label>
    <label>分店名稱<input maxLength={120} value={name} onChange={e=>setName(e.target.value)}/></label>
    <ShopNoteFields locale={walk.locale} text={text} until={until} onText={setText} onUntil={setUntil}/>
    {text.trim() && (!expiresAt || Date.parse(expiresAt) <= Date.now()) && <p role="status">請選擇未來的有效時間，以預覽分店消息。</p>}
    <div className="os-destination-walk os-walk-draft"><ShopStopPreview stop={{walkId:walk.id,stopId:stop.id,title:walk.title,position:position+1,name:stop.name,detail:stop.detail}} branchName={name.trim() || '分店消息'} text={text} expiresAt={expiresAt} locale={walk.locale}/></div>
  </div>;
}
