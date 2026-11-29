'use client';
import {useEffect, useRef, useState} from 'react';
import {request} from '../../lib/trips/repository';
import {stopNoteState, stopsSummary, type MerchantStopRow} from '../../lib/walks/merchant-stops';
import {useApp} from './ui';

type Branch = {id: string; name: string};
type BranchSummary = {branchId: string; revision: number; note: string | null; expiresAt: string | null;
  link: {walkId: string; stopId: string} | null;
  preview: {walkId: string; stopId: string; title: string; name: string} | null;
  unavailable: boolean};

const endpoint = '/api/merchant/walk-note';

/** Read-only view of every branch's linked walk stop and the state of its visitor note. */
export function MerchantWalkStops({actorId, merchantId, branches}: {actorId: string; merchantId: string; branches: Branch[]}) {
  const {t, locale} = useApp();
  const [rows, setRows] = useState<MerchantStopRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  // The parent rebuilds its branch array on every render; read the latest copy without
  // refetching the summary for an identical branch list.
  const latest = useRef(branches);
  latest.current = branches;
  const branchIds = branches.map(branch => branch.id).join(',');
  useEffect(() => {
    const controller = new AbortController();
    const list = latest.current;
    setRows(null);
    setFailed(false);
    if (!list.length) { setRows([]); return () => controller.abort(); }
    const query = new URLSearchParams({merchantId, branchIds: list.map(branch => branch.id).join(',')});
    void request<{branches: BranchSummary[]}>(endpoint + '?' + query, 'GET', undefined, controller.signal, actorId)
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result.ok) { setFailed(true); setRows([]); return; }
        const names = new Map(list.map(branch => [branch.id, branch.name]));
        setRows(result.data.branches.flatMap(branch => branch.link ? [{
          branchName: names.get(branch.branchId) ?? branch.branchId,
          title: branch.preview?.title ?? branch.link.walkId,
          stopName: branch.preview?.name ?? branch.link.stopId,
          state: stopNoteState(branch.note, branch.expiresAt),
          expiresAt: branch.expiresAt,
          unavailable: branch.unavailable,
        } satisfies MerchantStopRow] : []));
      });
    return () => controller.abort();
  }, [actorId, merchantId, branchIds]);
  const summary = rows ? stopsSummary(rows) : null;
  const stateText = (row: MerchantStopRow) => row.state === 'live' ? t('live','現行消息')
    : row.state === 'expired' ? t('expired','已過期')
      : row.state === 'expiring' ? t('expiring soon','即將到期')
        : t('no note published','未發布消息');
  return <section className="k-card k-collab-card" id="merchant-walk-stops">
    <h2>{t('My walk stops','我的路線站點')}</h2>
    {!rows && !failed && <p role="status">{t('Loading linked stops…','正在載入已連結站點…')}</p>}
    {failed && <p role="alert">{t('Some branches could not be read.','部分分店未能讀取。')}</p>}
    {rows && rows.length === 0 && !failed && <p>{t('No branch is linked to a walk stop yet.','暫未有任何分店連結到路線站點。')}</p>}
    {rows && rows.length > 0 && <table className="os-merchant-stops">
      <thead><tr><th>{t('Branch','分店')}</th><th>{t('Route','路線')}</th><th>{t('Stop','站點')}</th><th>{t('Note','消息')}</th><th>{t('Expires','到期')}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.branchName + row.title + row.stopName}>
        <td>{row.branchName}</td>
        <td>{row.title}{row.unavailable && <span> · {t('route unavailable','路線暫時無法讀取')}</span>}</td>
        <td>{row.stopName}</td>
        <td>{stateText(row)}</td><td>{row.expiresAt ? new Date(row.expiresAt).toLocaleDateString(locale) : '—'}</td>
      </tr>)}</tbody>
    </table>}
    {summary && summary.reminders > 0 && <p role="status">{t('Expiry reminders','到期提醒')}：
      {summary.expiring > 0 ? t(summary.expiring + ' expiring soon', summary.expiring + ' 個即將到期') : ''}
      {summary.expiring > 0 && summary.expired > 0 ? ' · ' : ''}
      {summary.expired > 0 ? t(summary.expired + ' already expired', summary.expired + ' 個已過期') : ''}
      {t('. Update the note from the branch editor above.', '。請在上方分店編輯器更新消息。')}</p>}
  </section>;
}
