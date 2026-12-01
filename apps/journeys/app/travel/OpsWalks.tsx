'use client';
import {useEffect,useRef,useState} from 'react';
import {useApp} from './ui';
import {DistrictEditor} from './DistrictEditor';
import {PilotCohortReport} from './PilotCohortReport';
import {walkCoverage} from '../../lib/walks/coverage';
import {readinessSummary, walkReadiness, type ReadinessKey} from '../../lib/walks/readiness';
import {publicationGroups} from '../../lib/walks/publications';

type Publication={id:string;walkId:string;destinationSlug:string;locale:string;guideId:string;guideVersion:number;status:'approved'|'revoked';reason:string;articleSlug:string|null;approvedAt:string;stale:boolean;staleReason:string|null;destinationPublished:boolean;linkedBranches:number;liveNotes:number;reviewed:{title:string;articleSlug:string;stops?:number;demo?:boolean}|null};
type Candidate={guideId:string;title:string;version:number;creatorName:string;city:string|null;publishedAt:string|null;destinationSlug:string|null;suggestedWalkId:string};
type ReviewedWalk={walkId:string;title:string;articleSlug:string;locale:string;destinationSlug:string;demo?:boolean};
type WalkMetric={walkId:string;views:number;sessions:number;saves:number;firstStops:number;completed:number;tripCopies:number};
type Payload={publications:Publication[];candidates:Candidate[];reviewedWalks:ReviewedWalk[];metrics:{day:string;walks:WalkMetric[]}};

const rate=(part:number,total:number)=>total>0?`${Math.round(part/total*100)}%`:'—';

export function OpsWalks({actorId,enabled}:{actorId:string;enabled:boolean}){
 const {t}=useApp();
 const [data,setData]=useState<Payload|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const [walkId,setWalkId]=useState(''),[destinationSlug,setDestinationSlug]=useState(''),[locale,setLocale]=useState('zh-hk'),[candidate,setCandidate]=useState(''),[articleSlug,setArticleSlug]=useState('');
 const pending=useRef<{requestId:string;command:Record<string,unknown>}|null>(null),epoch=useRef(0),writing=useRef(false);
 useEffect(()=>{epoch.current++;return()=>{epoch.current++;};},[actorId]);
 async function load(){
  const own=epoch.current;setBusy(true);setError('');
  try{
   const response=await fetch('/api/ops/walks',{cache:'no-store'});const body=await response.json();
   if(own!==epoch.current)return;
   if(!response.ok||!body.ok)throw Error(body.code??'UNAVAILABLE');
   setData(body.data);
  }catch(next){
   if(own===epoch.current)setError(next instanceof Error&&next.message!=='UNAVAILABLE'?next.message:'UNAVAILABLE');
  }finally{if(own===epoch.current)setBusy(false);}
 }
 useEffect(()=>{if(actorId&&enabled)void load();return()=>{epoch.current++;};},[actorId,enabled]);
 async function send(command:Record<string,unknown>){
  if(writing.current)return;
  pending.current??={requestId:crypto.randomUUID(),command};
  writing.current=true;setBusy(true);setMessage('');
  try{
   const response=await fetch('/api/ops/walks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(pending.current)});
   const body=await response.json();
   if(!response.ok||!body.ok){
    if(body?.code!=='UNAVAILABLE')pending.current=null;
    setError(body?.code??'UNAVAILABLE');
    return;
   }
   pending.current=null;setError('');setMessage(t('Destination walk updated.','已更新目的地步行路線。'));
   await load();
  }catch{setError('UNAVAILABLE');}
  finally{writing.current=false;setBusy(false);}
 }
 if(!enabled)return <section className="k-card"><p role="status">{t('Operations services are not connected yet.','營運服務尚未接通。')}</p></section>;
 const chosen=data?.candidates.find(row=>row.guideId===candidate);
 return <section className="k-card"><h2>{t('Destination walks','目的地步行路線')}</h2>
  <p>{t('Approval pins one published guide version to one destination walk. A newer creator version or a withdrawal falls back to the reviewed pilot until it is approved again.','每個目的地步行路線只會對應一個已核對的攻略版本；創作者發布新版本或撤回後，路線會回到示範內容，直到重新核對。')}</p>
  {error&&<p role="alert">{t('The request could not be completed: ','請求未能完成：')}{error}</p>}
  {!data&&!error&&<p role="status">{t('Loading destination walks…','正在載入目的地步行路線…')}</p>}
  {data&&<>
   <h3>{t('Approve a published version','核對已發布版本')}</h3>
   <form onSubmit={event=>{event.preventDefault();const reviewed=data?.reviewedWalks.find(row=>row.walkId===walkId);if(!chosen||!destinationSlug.trim())return;void send({type:'approve',...(reviewed?{walkId:reviewed.walkId}:{}),destinationSlug:destinationSlug.trim(),locale,guideId:chosen.guideId,guideVersion:chosen.version,reason:'Operations review',...(articleSlug.trim()?{articleSlug:articleSlug.trim()}:{})});}}>
    <label>{t('Published guide','已發布攻略')}<select style={{maxWidth:'100%'}} value={candidate} disabled={busy} onChange={event=>{setCandidate(event.target.value);const next=data?.candidates.find(row=>row.guideId===event.target.value);if(next?.destinationSlug)setDestinationSlug(next.destinationSlug)}}>
     <option value="">{t('Choose a guide version','選擇攻略版本')}</option>
     {data.candidates.map(row=><option key={row.guideId} value={row.guideId}>{row.title} · {t('version','第')} {row.version} · {row.creatorName}</option>)}
    </select></label>
    <label>{t('Reviewed walk','已審核路線')}<select style={{maxWidth:'100%'}} value={walkId} disabled={busy} onChange={event=>{const next=data?.reviewedWalks.find(row=>row.walkId===event.target.value);setWalkId(event.target.value);if(next){setLocale(next.locale);setDestinationSlug(next.destinationSlug)}}}>
     <option value="">{t('No reviewed walk: create a creator destination walk','不選已審核路線：建立創作者目的地路線')}</option>
     {(data.reviewedWalks??[]).map(row=><option key={row.walkId} value={row.walkId}>{row.title} · {row.walkId}</option>)}
    </select></label>
    <label>{t('Destination slug','目的地網址代號')}<input required style={{maxWidth:'100%'}} maxLength={200} value={destinationSlug} disabled={busy} onChange={event=>setDestinationSlug(event.target.value)}/></label>
    <label>{t('Language','語言')}<select style={{maxWidth:'100%'}} value={locale} disabled={busy} onChange={event=>setLocale(event.target.value)}><option value="zh-hk">zh-hk</option><option value="zh-tw">zh-tw</option></select></label>
    <label>{t('Article slug (optional)','文章網址代號（選填）')}<input style={{maxWidth:'100%'}} maxLength={120} pattern="[a-z0-9-]+" value={articleSlug} disabled={busy} onChange={event=>setArticleSlug(event.target.value)}/></label>
    <button className="k-btn primary" disabled={busy||!chosen||!destinationSlug.trim()}>{writing.current?t('Saving…','正在儲存…'):walkId?t('Approve this walk','核對這條路線'):t('Create destination walk','建立目的地路線')}</button>
    {chosen&&!walkId&&<p role="status">{t('Creates a creator-authored walk:','會建立創作者路線：')} {chosen.suggestedWalkId}</p>}
   </form>
   {message&&<p role="status">{message}</p>}
   {data.publications.length===0?<p>{t('No walk has been approved yet.','暫未核對任何路線。')}</p>
     :(['approved','revoked'] as const).map(state=>{
      const rows=publicationGroups(data.publications)[state];
      if(rows.length===0)return null;
      return <section key={state}><h3>{state==='approved'?t('Approved routes','已核對路線'):t('Revoked routes','已撤回路線')} ({rows.length})</h3><ul>
    {rows.map(row=>{
      const metric=data.metrics.walks.find(item=>item.walkId===row.walkId);
      const readiness=walkReadiness({status:row.status,stale:row.stale,destinationPublished:row.destinationPublished,
        linkedBranches:row.linkedBranches,liveNotes:row.liveNotes,stops:row.reviewed?.stops??3,views:metric?.views??0});
      const summary=readinessSummary(readiness);
      const label=(key:ReadinessKey)=>key==='approved'?t('approved','已核對'):key==='destination'?t('destination published','目的地已發布'):key==='version'?t('current version','版本最新'):key==='coverage'?t('branch coverage','分店覆蓋'):key==='notes'?t('shop note','分店消息'):t('today funnel','今日量度');
      return <li key={row.id} style={{overflowWrap:'anywhere'}}>
     <p><strong>{row.walkId}</strong> · {row.destinationSlug} · {row.locale} · {t('version '+row.guideVersion,'第 '+row.guideVersion+' 版')} · {row.status} · {t('linked branches','已連結分店')} {row.linkedBranches} · {t('live notes','現行消息')} {row.liveNotes}</p>
     {row.reviewed?<p>{t('Reviewed route','已審核示範路線')} · {row.reviewed.title} · {t('article','文章')} {row.reviewed.articleSlug}</p>:<p>{t('Creator destination walk','創作者目的地路線')}</p>}
     {row.articleSlug&&<p>{t('Article','文章')} · {row.articleSlug}</p>}
     {row.reviewed?.demo&&<p role="status">{t('Demo content, not verified on the ground.','合成示範內容，未經真實現場核對。')}</p>}
     {(()=>{const coverage=walkCoverage({stops:row.reviewed?.stops??3,linkedBranches:row.linkedBranches,liveNotes:row.liveNotes});
       return <p className="os-coverage">{t('Stop coverage','站點覆蓋')} {coverage.linked}/{coverage.total} · {t('live notes','現行消息')} {coverage.live}/{coverage.total}
         {coverage.gaps>0&&` · ${t(coverage.gaps+' stops without a branch',coverage.gaps+' 站未有分店連結')}`}
         {coverage.linkedWithoutLive>0&&` · ${t(coverage.linkedWithoutLive+' linked stops without a live note',coverage.linkedWithoutLive+' 站已連結但未發布消息')}`}</p>})()}
     <p className="os-readiness">{t('Readiness','準備清單')} {summary.ready}/{summary.total} · {readiness.map(item=>`${label(item.key)} ${item.ok?'✓':'—'}`).join(' · ')}</p>
     {(row.stale||!row.destinationPublished)&&<p role="status">{row.stale?t('Falls back until re-approved: ','需要重新核對：')+(row.staleReason??''):t('Destination is not published.','目的地尚未發布。')}</p>}
     {row.status==='approved'&&<button className="k-btn" disabled={busy} onClick={()=>void send({type:'revoke',walkId:row.walkId,reason:'Operations revoke'})}>{t('Revoke','撤回')}</button>}
    </li>;})}
   </ul></section>;})}
   <h3>{t('Measured funnel','量度漏斗')} · {data.metrics.day} UTC</h3>
   {data.metrics.walks.length===0?<p>{t('No consented walk events for this day yet.','此日暫未收到已同意量度的路線事件。')}</p>:<table>
    <thead><tr><th>{t('Walk','路線')}</th><th>{t('Views','瀏覽')}</th><th>{t('Sessions','工作階段')}</th><th>{t('Saved','已儲存')}</th><th>{t('First stop','首站')}</th><th>{t('Completed','完成')}</th><th>{t('Trip copies','行程副本')}</th></tr></thead>
    <tbody>{data.metrics.walks.map(row=><tr key={row.walkId}><td>{row.walkId}</td><td>{row.views}</td><td>{row.sessions}</td><td>{row.saves} ({rate(row.saves,row.sessions)})</td><td>{row.firstStops} ({rate(row.firstStops,row.sessions)})</td><td>{row.completed} ({rate(row.completed,row.sessions)})</td><td>{row.tripCopies} ({rate(row.tripCopies,row.sessions)})</td></tr>)}</tbody>
   </table>}
    <DistrictEditor key={actorId+data.publications.map(row=>row.id+row.status).join(',')}/>
    <PilotCohortReport/>
  </>}
 </section>;
}
