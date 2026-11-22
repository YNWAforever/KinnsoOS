'use client';
import {useEffect, useState} from 'react';
import {request} from '../../lib/trips/repository';
import {stopNoteState, stopsSummary, type MerchantStopRow} from '../../lib/walks/merchant-stops';
import {useApp} from './ui';

type Branch = {id: string; name: string};
type BranchNote = {note: string | null; expiresAt: string | null;
  previews: {walkId: string; stopId: string; title: string; name: string}[]; link: {walkId: string; stopId: string} | null};

const endpoint = '/api/merchant/walk-note';

/** Read-only view of every branch's linked walk stop and the state of its visitor note. */
export function MerchantWalkStops({actorId, merchantId, branches}: {actorId: string; merchantId: string; branches: Branch[]}) {
  const {t, locale} = useApp();
  const [rows, setRows] = useState<MerchantStopRow[] | null>(null);
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setRows(null);
    setFailed(0);
    void Promise.all(branches.map(async branch => {
      const result = await request<BranchNote>(endpoint + '?' + new URLSearchParams({merchantId, branchId: branch.id}),
        'GET', undefined, controller.signal, actorId);
      if (controller.signal.aborted) return null;
      if (!result.ok) return {error: true} as const;
      const {link, previews} = result.data;
      if (!link) return null;
      const preview = previews.find(item => item.walkId === link.walkId && item.stopId === link.stopId);
      return {
        branchName: branch.name,
        title: preview?.title ?? link.walkId,
        stopName: preview?.name ?? link.stopId,
        state: stopNoteState(result.data.note, result.data.expiresAt),
        expiresAt: result.data.expiresAt,
      } satisfies MerchantStopRow;
    })).then(results => {
      if (controller.signal.aborted) return;
      const failures = results.filter((result): result is {error: true} => Boolean(result) && 'error' in result!);
      const goods = results.filter((result): result is MerchantStopRow => Boolean(result) && !('error' in result!));
      setFailed(failures.length);
      setRows(goods);
    });
    return () => controller.abort();
  }, [actorId, merchantId, branches]);
  const summary = rows ? stopsSummary(rows) : null;
  const stateText = (row: MerchantStopRow) => row.state === 'live' ? t('live','現行消息')
    : row.state === 'expired' ? t('expired','已過期')
      : row.state === 'expiring' ? t('expiring soon','即將到期')
        : t('no note published','未發布消息');
  return <section className="k-card k-collab-card" id="merchant-walk-stops">
    <h2>{t('My walk stops','我的路線站點')}</h2>
    {!rows && !failed && <p role="status">{t('Loading linked stops…','正在載入已連結站點…')}</p>}
    {failed > 0 && <p role="alert">{t('Some branches could not be read.','部分分店未能讀取。')}</p>}
    {rows && rows.length === 0 && <p>{t('No branch is linked to a walk stop yet.','暫未有任何分店連結到路線站點。')}</p>}
    {rows && rows.length > 0 && <table className="os-merchant-stops">
      <thead><tr><th>{t('Branch','分店')}</th><th>{t('Route','路線')}</th><th>{t('Stop','站點')}</th><th>{t('Note','消息')}</th><th>{t('Expires','到期')}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.branchName + row.title + row.stopName}>
        <td>{row.branchName}</td><td>{row.title}</td><td>{row.stopName}</td>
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
