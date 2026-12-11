'use client';
import Link from 'next/link';
import {useEffect,useState} from 'react';
import {pilotWindowDays} from '../../../lib/ops/pilot-report';
import {walkMarkets, type WalkDecision, type WalkMarket, type WalkRunReport, type WalkWindow} from '../../../lib/pilot/walk-field';
import {DistrictDecision,DistrictFieldPlan,FieldCounts} from './DistrictFieldReview';
import {useApp} from '../ui';
import {formStyle,submitData,uuidPattern,type PilotSectionProps} from './PilotRun';

const marketNames:Record<WalkMarket,[string,string]> = {'west-kowloon':['West Kowloon','西九龍'],xinyi:['Xinyi','信義']};
const utcDay = (daysAgo:number) => new Date(Date.now()-daysAgo*86_400_000).toISOString().slice(0,10);

export function WalkFieldPilot({snapshot,canWrite,confirm,canReadReport}:PilotSectionProps & {canReadReport:boolean}) {
  const {t,href} = useApp();
  const {walk,run} = snapshot;
  const [customRange,setRange] = useState(() => ({from:utcDay(14),to:utcDay(1)}));
  const from=walk?.fieldPlan?.from??customRange.from, to=walk?.fieldPlan?.to??customRange.to;
  const [report,setReport] = useState<WalkRunReport|null>(null);
  const [error,setError] = useState(false);
  const [invalid,setInvalid] = useState(false);
  useEffect(() => {
    if (!run || !canReadReport) return;
    const controller = new AbortController();
    setReport(null); setError(false);
    const query = new URLSearchParams({from,to,runId:run.id});
    void fetch('/api/ops/pilot-report?'+query,{signal:controller.signal}).then(async response => {
      if (!response.ok) throw new Error('report');
      const body = await response.json();
      if (!controller.signal.aborted) setReport(body.data);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  },[run?.id,run?.revision,from,to,canReadReport]);
  if (!walk || !run) return null;
  const common = {runId:run.id,expectedRevision:run.revision};
  const funnel = (window:WalkWindow) => window.savedSessions ? `${window.firstStopAfterSaveSessions} / ${window.savedSessions}` : t('No measured saves','未錄得儲存');
  const districtFunnel = (window:WalkWindow) => window.districtDaySaves === undefined ? null : window.districtDaySaves === 0
    ? t('0 check-ins / 0 saves · rate unavailable','0 次記錄／0 次儲存 · 未能計算比例') : `${window.districtSecondWalkStarts??0} / ${window.districtDaySaves}`;
  return <section className="k-card">
    <h2>{t('Walk pilot markets','步行試行市場')}</h2>
    {canReadReport && <DistrictFieldPlan snapshot={snapshot} canWrite={canWrite} confirm={confirm}/>}
    {canWrite && <form style={formStyle} onSubmit={event=>{
      const {value,opener}=submitData(event);
      confirm({type:'assignWalkMarket',...common,participantId:value('participant'),market:value('market') as WalkMarket,branch:value('branch')||null},t('Assign market','分配市場'),opener);
    }}>
      <label>{t('Participant','參與者')}<select name="participant" required>{snapshot.participants.filter(p=>!['withdrawn','completed'].includes(p.status)).map(p=><option key={p.id} value={p.id}>{p.displayLabel} · {p.role}</option>)}</select></label>
      <label>{t('Assigned market','獲分配市場')}<select name="market">{walkMarkets.map(m=><option key={m} value={m}>{t(...marketNames[m])}</option>)}</select></label>
      <label>{t('Branch ID for an activated merchant','已啟用商戶的分店 ID')}<input name="branch" pattern={uuidPattern}/></label>
      <button className="k-btn">{t('Assign market','分配市場')}</button>
    </form>}
    {walk.markets.map(m=><section key={m.market}>
      <h3>{t(...marketNames[m.market])}</h3>
      <p>{t('Creator slots','創作者名額')} {m.creatorSlots}/2 · {t('Merchant slots','商戶名額')} {m.merchantSlots} · {t('Traveller slots','旅客名額')} {m.travellerSlots}</p>
      <p>{t('Pending reviews','待審核')} {m.pendingReviews} · {t('Current walks','現行路線')} {m.currentWalks} · {t('Linked branches','已連結分店')} {m.linkedBranches} · {t('Current notes','現行消息')} {m.currentNotes}</p>
      <ul>{walk.assignments.filter(a=>a.market===m.market).map(a=><li key={a.participantId}>{snapshot.participants.find(p=>p.id===a.participantId)?.displayLabel}{a.branchId && <> · {a.branchId}</>}</li>)}</ul>
      {m.pendingReviews>0 && <a href="#pilot-intake-review">{t('Review submitted guides','審核已提交指南')}</a>}{' '}
      <Link href={href('ops?view=walks')}>{t('Review destination walks','審核目的地路線')}</Link>
      {m.expiredBranchIds.map(id=><p key={id}><Link href={href('merchant?branch='+id+'#merchant-walk-note')}>{t('Expired branch note','已過期分店消息')} · {id}</Link></p>)}
      {walk.approvals.filter(a=>a.market===m.market && !a.bound).map(a=><p key={a.publicationId}>{a.walkId} · v{a.version}{' '}{canWrite && run.status==='running' && <button className="k-btn" onClick={e=>confirm({type:'bindWalkApproval',...common,participantId:a.participantId,market:a.market,publicationId:a.publicationId},t('Bind reviewed walk','連結已審核路線'),e.currentTarget)}>{t('Bind reviewed walk','連結已審核路線')}</button>}</p>)}
    </section>)}
    {canReadReport && <><h3>{t('Consented sessions on pilot walks','試行路線的已同意工作階段')}</h3>
    {!walk.fieldPlan && <form onSubmit={event=>{const {value}=submitData(event);const next={from:value('from'),to:value('to')};setInvalid(pilotWindowDays(next.from,next.to)===null);if(pilotWindowDays(next.from,next.to)!==null)setRange(next);}}>
      <label>{t('From (UTC)','由（UTC）')}<input type="date" name="from" required defaultValue={customRange.from}/></label>{' '}
      <label>{t('To (UTC)','至（UTC）')}<input type="date" name="to" required max={utcDay(1)} defaultValue={customRange.to}/></label>{' '}
      <button className="k-btn">{t('Apply dates','套用日期')}</button>
    </form>}
    {(error||invalid) && <p role="alert">{invalid?t('Choose up to 366 days.','請選擇不多於 366 日。'):t('Report unavailable.','暫未能載入報告。')}</p>}
    {report && <p>{t('Coverage as of','覆蓋情況截至')} <time>{report.generatedAt}</time></p>}
    {report?.markets.map(m=><section key={m.market}>
      <h4>{t(...marketNames[m.market])}</h4>
      <p>{t('Invited / consented participants','獲邀／已同意參與者')} {m.invited} / {m.consented}</p>
      <p>{t('Later first-stop visits / saved sessions','其後首站到訪／已儲存工作階段')} · {m.window.from} – {m.window.to} · {funnel(m.window)}</p>
      {districtFunnel(m.window) && <p>{t('Second-walk first stops visited / saved district days','第二條路線首站到訪／已儲存一日遊')} · {districtFunnel(m.window)}</p>}
      {m.fieldCheckedWalks!==undefined && <p>{t('Field-checked walks','已實地核對的路線')} {m.fieldCheckedWalks} / {m.currentWalks} · {t('Open route problems','待處理路線問題')} {m.openRouteProblems}{m.openConnectorProblems!==undefined && <> · {t('Open connector problems','待處理連接段問題')} {m.openConnectorProblems}</>}</p>}
       <p>{t('Comparison','比較')} · {m.comparison.from} – {m.comparison.to} · {funnel(m.comparison)}</p>
      {districtFunnel(m.comparison) && <p>{t('Comparison second-walk first stops visited / saved district days','比較期第二條路線首站到訪／已儲存一日遊')} · {districtFunnel(m.comparison)}</p>}
      {canWrite && run.status==='running' && !walk.decisions.some(d=>d.market===m.market) && (walk.fieldPlan ? (to<=utcDay(1) ? <DistrictDecision key={report.reportDigest+run.revision} plan={walk.fieldPlan} market={m.market} report={report} revision={run.revision} confirm={confirm}/> : <p>{t('Review the decision after the final UTC day closes.','請在最後一個 UTC 日結束後審核決定。')}</p>) : <form style={formStyle} onSubmit={event=>{
        const {value,opener}=submitData(event);confirm({type:'decideWalkMarket',...common,market:m.market,decision:value('decision') as WalkDecision,reason:value('reason'),reportDigest:report.reportDigest,from:m.window.from,to:m.window.to},t('Record market decision','記錄市場決定'),opener);
      }}><label>{t('Market decision','市場決定')}<select name="decision" defaultValue="" required><option value="" disabled>{t('Choose a decision','選擇決定')}</option><option value="continue">{t('Continue','繼續')}</option><option value="revise">{t('Revise','修訂')}</option><option value="stop">{t('Stop','停止')}</option></select></label>
        <label>{t('Decision reason','決定原因')}<textarea name="reason" required maxLength={1000}/></label><button className="k-btn">{t('Record market decision','記錄市場決定')}</button></form>)}
    </section>)}
    </>}
    {walk.decisions.map(d=><article key={d.market}><h4>{t(...marketNames[d.market])} · {d.decision}</h4><p>{d.reason} · <time>{d.decidedAt}</time></p>
      <details><summary>{t('View recorded figures','查看已記錄數字')}</summary>{d.snapshot.markets.filter(m=>m.market===d.market).map(m=><p key={m.market}>{m.window.from} – {m.window.to} · {funnel(m.window)} · {t('Current walks','現行路線')} {m.currentWalks} · {t('Current notes','現行消息')} {m.currentNotes}{m.fieldCheckedWalks!==undefined && <> · {t('Field-checked walks','已實地核對的路線')} {m.fieldCheckedWalks} · {t('Open route problems','待處理路線問題')} {m.openRouteProblems}{m.openConnectorProblems!==undefined && <> · {t('Open connector problems','待處理連接段問題')} {m.openConnectorProblems}</>}</>}{districtFunnel(m.window) && <> · {t('Second-walk first stops visited / saved district days','第二條路線首站到訪／已儲存一日遊')} {districtFunnel(m.window)}</>}</p>)}<code style={{overflowWrap:'anywhere'}}>{d.snapshot.candidateReleaseSha}</code></details>
      {d.snapshot.fieldEvidence && <><FieldCounts summary={d.snapshot.fieldEvidence.summary}/><p>{t('Agreed minimum','議定最低人數')} {d.snapshot.fieldEvidence.plan.minimumUnaided}/6 · {d.snapshot.fieldEvidence.plan.criteriaRef} · {t('Open access-critical cases','待處理重大通行個案')} {d.snapshot.fieldEvidence.openCritical} · {t('Action owner','行動負責人')} {d.snapshot.fieldEvidence.actionOwner}</p></>}
      <a href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(d,null,2))} download={`${run.id}-${d.market}.json`}>{t('Export recorded decision','匯出已記錄決定')}</a></article>)}
  </section>;
}
