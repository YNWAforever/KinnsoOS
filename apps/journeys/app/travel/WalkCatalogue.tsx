'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import {
  clearWalkCompletion, readCompletionDate, removeSavedWalk, resetSavedWalk,
  savedWalkEntries, walkChangeEvent,
} from '../../lib/walks/device-walks';
import { clearWalkNotes, noteCount } from '../../lib/walks/stop-notes';
import { accountWalkPlans, readAccountWalkIds, syncSavedWalk } from '../../lib/walks/account-saves';

type HubStop = { id: string; name: string; reviewedId?: string };
type HubWalk = { id: string; title: string; market: string; destination?: string; href: string; stops: HubStop[] };
type Entry = ReturnType<typeof savedWalkEntries>[number];

const dateText = (iso: string | null) => iso ? `完成於 ${iso.slice(0, 10)}` : '';

export function WalkCatalogue({ walks, kit }: { walks: HubWalk[]; kit: boolean }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [notes, setNotes] = useState<Record<string, number>>({});
  const [done, setDone] = useState<Record<string, string | null>>({});
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const heading = useRef<HTMLHeadingElement | null>(null);
  useEffect(() => {
    const read = () => {
      try {
        setEntries(savedWalkEntries(walks, key => localStorage.getItem(key)));
        setNotes(noteCount(walks, key => localStorage.getItem(key)));
        setDone(Object.fromEntries(walks.map(walk => [walk.id, readCompletionDate(key => localStorage.getItem(key), walk.id)])));
      } catch {
        setEntries([]); setNotes({}); setDone({});
      }
    };
    read();
    window.addEventListener('storage', read);
    window.addEventListener(walkChangeEvent, read);
    return () => {
      window.removeEventListener('storage', read);
      window.removeEventListener(walkChangeEvent, read);
    };
  }, [walks]);

  useEffect(() => {
    let active = true;
    const load = () => { void readAccountWalkIds().then(ids => { if (active) setAccountIds(ids); }); };
    load();
    window.addEventListener(walkChangeEvent, load);
    return () => { active = false; window.removeEventListener(walkChangeEvent, load); };
  }, [walks]);
  const after = (text: string) => {
    setConfirm(''); setMessage(text);
    window.dispatchEvent(new Event(walkChangeEvent));
    heading.current?.focus();
  };
  function restart(walkId: string) {
    try { resetSavedWalk(localStorage, walkId); clearWalkCompletion(localStorage, walkId); } catch { /* Unreadable storage simply shows no progress. */ }
    after('已重設進度，筆記已保留，可重新出發。');
  }
  function remove(walkId: string) {
    if (confirm !== walkId) { setConfirm(walkId); return; }
    try {
      removeSavedWalk(localStorage, walkId);
      clearWalkNotes(localStorage, walkId);
      clearWalkCompletion(localStorage, walkId);
    } catch { /* Unreadable storage simply shows no progress. */ }
    syncSavedWalk(walkId, false);
    after('已移除路線、筆記及完成記錄。');
  }
  if (entries === null) return <p role="status">正在讀取此裝置已儲存的路線…</p>;
  const saved = new Set(entries.map(entry => entry.plan.id));
  const accountRoutes = accountWalkPlans(walks, saved, accountIds);
  return <>
    <section aria-labelledby="saved-walks-heading">
      <h2 id="saved-walks-heading" ref={heading} tabIndex={-1}>已儲存路線</h2>
      {entries.length === 0
        ? <p>此裝置暫未儲存路線。開啟一條路線並儲存後，會在此顯示進度。</p>
        : <ul className="os-saved-walks">{entries.map(({ plan, visited, total, complete, nextStop }) => <li key={plan.id}>
          <p className="os-saved-market">{walks.find(walk => walk.id === plan.id)?.market}{walks.find(walk => walk.id === plan.id)?.destination ? ' · ' + walks.find(walk => walk.id === plan.id)?.destination : ''}</p>
          <h3><Link href={walks.find(walk => walk.id === plan.id)?.href ?? '#'}>{plan.title}</Link></h3>
          <p role="status">{complete ? '已走完整條路線' : `已到訪 ${visited} / ${total} 站`}</p>
          {nextStop && <p>下一站：{nextStop}</p>}
          {done[plan.id] && <p>{dateText(done[plan.id])}</p>}
          {(notes[plan.id] ?? 0) > 0 && <p>筆記 {notes[plan.id]} 則（只存於此裝置）</p>}
          <div className="k-actions">
            <Link className="k-btn" href={walks.find(walk => walk.id === plan.id)?.href ?? '#'}>繼續這條路線</Link>
            {visited > 0 && <button type="button" className="k-btn" onClick={() => restart(plan.id)}>重新開始這條路線</button>}
            {confirm === plan.id
              ? <><button type="button" className="k-btn primary" onClick={() => remove(plan.id)}>確認移除</button><button type="button" className="k-btn" onClick={() => setConfirm('')}>保留路線</button></>
              : <button type="button" className="k-btn" onClick={() => remove(plan.id)}>移除已儲存路線</button>}
          </div>
          {confirm === plan.id && <p>移除會同時清除此路線的筆記及完成記錄。</p>}
        </li>)}</ul>}
      {message && <p role="status">{message}</p>}
    </section>
    {accountRoutes.length > 0 && <section aria-labelledby="account-walks-heading">
      <h2 id="account-walks-heading">帳戶已儲存路線</h2>
      <p>來自你的帳戶；此裝置尚未儲存，開啟後可儲存離線副本。</p>
      <ul className="os-saved-walks">{accountRoutes.map(walk => <li key={walk.id}>
        <p className="os-saved-market">{walk.market}{walk.destination ? ` · ${walk.destination}` : ''}</p>
        <h3><Link href={walk.href}>{walk.title}</Link></h3>
      </li>)}</ul>
    </section>}
    {kit && walks.length > 0 && <section aria-labelledby="all-walks-heading">
      <h2 id="all-walks-heading">所有路線</h2>
      <ul className="os-walk-catalogue">{walks.map(walk => <li key={walk.id}>
        <p className="os-saved-market">{walk.market}{walk.destination ? ` · ${walk.destination}` : ''}</p>
        {saved.has(walk.id)
          ? <p><strong>{walk.title}</strong></p>
          : <p><Link className="public-content-link" href={walk.href}>{walk.title}</Link></p>}
        <p>{walk.stops.map(stop => stop.name).join(' · ')}</p>
        {!saved.has(walk.id) && <Link className="k-btn" href={walk.href}>開始這條路線</Link>}
      </li>)}</ul>
    </section>}
  </>;
}
