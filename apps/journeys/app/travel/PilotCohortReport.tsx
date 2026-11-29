'use client';
import { useEffect, useState, type FormEvent } from 'react';
import type { PilotReport } from '../../lib/ops/pilot-report';
import { useApp } from './ui';

const percent = (part: number, whole: number) => whole ? `${Math.round((part / whole) * 100)}%` : '—';
const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const defaultWindow = () => {
  const to = new Date(Date.now() - 86_400_000);
  const from = new Date(to.getTime() - 13 * 86_400_000);
  return { from: isoDay(from), to: isoDay(to) };
};
const validWindow = (from: string, to: string) => {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  return Number.isFinite(start) && Number.isFinite(end) && start <= end && end - start <= 366 * 86_400_000;
};

/**
 * The two pilot markets as cohorts. Every figure shows its numerator, denominator and the
 * observation window so an expansion target is never set from a bare percentage. Current
 * coverage is labelled separately from the closed-window funnel.
 */
export function PilotCohortReport() {
  const { t } = useApp();
  const [range, setRange] = useState(defaultWindow);
  const [draft, setDraft] = useState(range);
  const [market, setMarket] = useState('all');
  const [report, setReport] = useState<PilotReport | null>(null);
  const [failed, setFailed] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    setInvalid(false);
    fetch(`/api/ops/pilot-report?from=${range.from}&to=${range.to}`)
      .then(response => response.ok ? response.json() : Promise.reject(new Error('report')))
      .then(body => { if (active && body?.ok) setReport(body.data); else if (active) setFailed(true); })
      .catch(() => { if (active) { setFailed(true); setReport(null); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [range]);

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!validWindow(draft.from, draft.to)) {
      setInvalid(true);
      setFailed(true);
      setReport(null);
      return;
    }
    setRange(draft);
  }

  const markets = report ? (market === 'all' ? report.markets : report.markets.filter(row => row.destinationSlug === market)) : [];
  return <section aria-labelledby="pilot-cohort-report">
    <h3 id="pilot-cohort-report">{t('Pilot cohort report', '先導組別報告')}{report && ` · ${report.from} → ${report.to} (${report.windowDays} ${t('days', '日')})`}</h3>
    <form onSubmit={apply}>
      <label>{t('From (UTC)', '由（UTC）')}<input type="date" value={draft.from} onChange={event => setDraft(value => ({ ...value, from: event.target.value }))} /></label>
      <label>{t('To (UTC)', '至（UTC）')}<input type="date" value={draft.to} onChange={event => setDraft(value => ({ ...value, to: event.target.value }))} /></label>
      <label>{t('Market', '市場')}
        <select value={market} onChange={event => setMarket(event.target.value)}>
          <option value="all">{t('All pilot markets', '全部先導市場')}</option>
          {(report?.markets ?? []).map(row => <option key={row.destinationSlug} value={row.destinationSlug}>{row.destinationName}</option>)}
        </select>
      </label>
      <button className="k-btn" type="submit" disabled={loading}>{t('Apply', '套用')}</button>
    </form>
    {failed && <p role="status">{invalid ? t('Choose a valid window of up to 366 days.', '請選擇最長 366 日的有效日期範圍。') : t('Pilot report unavailable.', '暫未能載入先導報告。')}</p>}
    {!report && !failed && <p role="status">{t('Loading pilot report…', '正在載入先導報告…')}</p>}
    {report && <>
      <p>{t('Published walks and live merchant notes as of', '已發布路線及現行分店消息截至')} {new Date(report.generatedAt).toISOString()}</p>
      {markets.length === 0
        ? <p>{t('No approved walks have been published in this window.', '此期間暫未發布任何已核對路線。')}</p>
        : <table>
          <thead><tr>
            <th>{t('Market', '市場')}</th><th>{t('Published walks', '已發布路線')}</th><th>{t('Approved in window', '期內核對')}</th>
            <th>{t('Creators in window', '期內創作者')}</th><th>{t('Median approval', '核對中位數')}</th>
            <th>{t('Branches with a current note', '有現行分店消息的分店')}</th><th>{t('Saved → first stop', '儲存 → 首站')}</th>
            <th>{t('Not attributed', '未能歸屬')}</th>
          </tr></thead>
          <tbody>{markets.map(row => <tr key={row.destinationSlug}>
            <td>{row.destinationName}</td>
            <td>{row.publishedWalks}</td>
            <td>{row.approvedInWindow}</td>
            <td>{row.creatorsInWindow}</td>
            <td>{row.approvalLatency.medianHours === null ? '—' : `${row.approvalLatency.medianHours} ${t('hours', '小時')} (n=${row.approvalLatency.sample})`}</td>
            <td>{row.branchesWithCurrentNote}</td>
            <td>{row.firstStopAfterSaveSessions} / {row.savedSessions} ({percent(row.firstStopAfterSaveSessions, row.savedSessions)})</td>
            <td>{row.unattributedSavedSessions}</td>
          </tr>)}</tbody>
        </table>}
      {markets.some(row => row.unattributedSavedSessions > 0) &&
        <p>{t('Saves that could not be tied to one approval are excluded from the funnel and shown as not attributed.', '未能對應單一核對紀錄的儲存不會計入漏斗，並顯示為未能歸屬。')}</p>}
      {report.markets.length > 1 && market === 'all' && <p>{t('Compare the first two cohorts before setting expansion targets:', '設定擴展目標前，先比較首兩個組別：')}
        {' '}{report.markets.slice(0, 2).map(row => row.destinationName).join(' · ')}</p>}
    </>}
  </section>;
}
