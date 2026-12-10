import { useState, useRef } from 'react';
import { arrivalKeys, fieldWindowEnd, parseFieldSummary, type FieldPlan, type FieldSummary } from '../../../lib/pilot/field-evidence';
import type { WalkDecision, WalkMarket, WalkRunReport } from '../../../lib/pilot/walk-field';
import { useApp } from '../ui';
import { formStyle, submitData, type PilotSectionProps } from './PilotRun';

export function DistrictFieldPlan({snapshot,canWrite,confirm}:PilotSectionProps) {
  const {t}=useApp();
  const run=snapshot.run, plan=snapshot.walk?.fieldPlan;
  const [first,setFirst]=useState(plan?.from??'');
  if(!run) return null;
  return <>
    {plan && <p>{t('Agreed field window (UTC)','已議定實地觀察日期（UTC）')} {plan.from} – {plan.to} · {t('Minimum observed unaided arrivals','最低目擊自行抵達人數')} {plan.minimumUnaided}/6 · {plan.criteriaRef}</p>}
    {canWrite && run.status==='draft' && <details><summary>{t('Agree district field criteria','議定地區實地觀察準則')}</summary>
      <form style={formStyle} onSubmit={event=>{
        const {value,opener}=submitData(event);
        confirm({type:'configureDistrictFieldPlan',runId:run.id,expectedRevision:run.revision,firstDay:first,minimumUnaided:Number(value('minimum')),criteriaRef:value('reference')},t('Confirm field criteria','確認實地觀察準則'),opener);
      }}>
        <label>{t('First UTC day','首日（UTC）')} <input type="date" required value={first} onChange={e=>setFirst(e.target.value)}/></label>
        {/^\d{4}-\d{2}-\d{2}$/.test(first) && <p>{t('Last UTC day','最後一日（UTC）')} {fieldWindowEnd(first)}</p>}
        <label>{t('Minimum observed unaided arrivals out of six','六人中最少須目擊自行抵達的人數')} <input type="number" name="minimum" required min={1} max={6} defaultValue={plan?.minimumUnaided}/></label>
        <label>{t('Approved criteria reference','已核准準則參照')} <input name="reference" required maxLength={120} defaultValue={plan?.criteriaRef}/></label>
        <button className="k-btn">{t('Save agreed field plan','儲存已議定實地計劃')}</button>
      </form></details>}
  </>;
}

const labels = {
  observedUnaided:['Observed unaided','目擊自行抵達'], observedAssisted:['Observed assisted','目擊在協助下抵達'], observedDidNotReach:['Observed did not reach','目擊未能抵達'],
  reportedUnaided:['Self-reported unaided','自述自行抵達'], reportedAssisted:['Self-reported assisted','自述在協助下抵達'], reportedDidNotReach:['Self-reported did not reach','自述未能抵達'],
} as const;
export function FieldCounts({summary}:{summary:FieldSummary}) {
  const {t}=useApp();
  return <><div style={{overflowX:'auto'}}><table><caption>{t('Arrivals by edition','各版本抵達情況')}</caption><thead><tr><th>{t('Outcome','結果')}</th><th>{t('Total','合計')}</th>
    {summary.editions.map(e=><th key={e.editionId}><code>{e.editionId}</code></th>)}</tr></thead>
    <tbody>{arrivalKeys.map(k=><tr key={k}><th scope="row">{t(labels[k][0],labels[k][1])}</th><td>{summary.editions.reduce((n,e)=>n+e[k],0)}</td>{summary.editions.map(e=><td key={e.editionId}>{e[k]}</td>)}</tr>)}</tbody></table></div>
    <p>{t('Missed','缺席')} {summary.missed} · {t('Withdrawn','退出')} {summary.withdrawn} · {t('Unknown or incomplete','未知或未完整')} {summary.unresolved}</p></>;
}

export function DistrictDecision({plan,market,report,revision,confirm}:{plan:FieldPlan;market:WalkMarket;report:WalkRunReport;revision:number;confirm:PilotSectionProps['confirm']}) {
  const {t}=useApp();
  const [summary,setSummary]=useState<FieldSummary|null>(null);
  const [invalid,setInvalid]=useState(false), [critical,setCritical]=useState('');
  const latest=useRef(0);
  const qualified=summary && critical==='0' && summary.editions.reduce((sum,e)=>sum+e.observedUnaided,0)>=plan.minimumUnaided;
  return <form style={formStyle} onSubmit={event=>{
    const {value,opener}=submitData(event);
    if(!summary || !critical || (value('decision')==='continue' && !qualified))return;
    confirm({type:'decideWalkMarket',runId:report.runId,market,decision:value('decision') as WalkDecision,reason:value('reason'),from:plan.from,to:plan.to,expectedRevision:revision,reportDigest:report.reportDigest,
      fieldReview:{summary,openCritical:Number(critical),actionOwner:value('owner')}},t('Record market decision','記錄市場決定'),opener);
  }}>
    <label>{t('Field summary JSON','實地觀察摘要 JSON')} <input type="file" accept=".json,application/json" required onChange={async e=>{
      const sequence=++latest.current;
      const file=e.currentTarget.files?.[0]; setSummary(null);setInvalid(false);
      if(!file)return;
      try {
        if(file.size>16000)throw Error();
        const s=parseFieldSummary(JSON.parse(await file.text()));
        if(s.market!==market || s.from!==plan.from || s.to!==plan.to || s.runId!==report.runId || s.releaseSha!==report.candidateReleaseSha)throw Error();
        if(sequence===latest.current)setSummary(s);
      }catch{if(sequence===latest.current)setInvalid(true);}
    }}/></label>
    {invalid && <p role="alert">{t('Choose the six-place summary for this run, release, district and window.','請選擇此計劃、版本、地區及日期範圍的六人摘要。')}</p>}
    {summary && <FieldCounts summary={summary}/>}
    <label>{t('Open access-critical cases verified against case list','已核對個案清單的待處理重大通行個案數目')} <input type="number" required min={0} max={999999} value={critical} onChange={e=>setCritical(e.target.value)}/></label>
    <label>{t('Market decision','市場決定')} <select name="decision" defaultValue="" required><option value="" disabled>{t('Choose a decision','選擇決定')}</option><option value="continue" disabled={!qualified}>{t('Continue','繼續')}</option><option value="revise">{t('Revise','修訂')}</option><option value="stop">{t('Stop','停止')}</option></select></label>
    <label>{t('Decision reason','決定原因')} <textarea name="reason" required maxLength={1000}/></label>
    <label>{t('Next action owner reference','後續行動負責人參照')} <input name="owner" required maxLength={120}/></label>
    <button className="k-btn" disabled={!summary}>{t('Record market decision','記錄市場決定')}</button>
  </form>;
}
