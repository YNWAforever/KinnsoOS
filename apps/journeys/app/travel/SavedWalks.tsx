'use client';
import Link from 'next/link';
import {useEffect, useState} from 'react';
import {removeSavedWalk, resetSavedWalk, savedWalkEntries, walkChangeEvent} from '../../lib/walks/device-walks';

type HubWalk = {id:string; title:string; market:string; href:string; stops:{id:string; reviewedId?:string; name:string}[]};
type Entry = ReturnType<typeof savedWalkEntries>[number];

export function SavedWalks({walks}:{walks:HubWalk[]}) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const read = () => {
      try { setEntries(savedWalkEntries(walks, key => localStorage.getItem(key))); }
      catch { setEntries([]); }
    };
    read();
    window.addEventListener('storage', read);
    window.addEventListener(walkChangeEvent, read);
    return () => {
      window.removeEventListener('storage', read);
      window.removeEventListener(walkChangeEvent, read);
    };
  }, [walks]);
  function remove(walkId:string) {
    if (confirm !== walkId) { setConfirm(walkId); return; }
    try { removeSavedWalk(localStorage, walkId); } catch { /* The list below reflects readable storage only. */ }
    setConfirm('');
    window.dispatchEvent(new Event(walkChangeEvent));
  }
  function restart(walkId:string) {
    try { resetSavedWalk(localStorage, walkId); } catch { /* The list below reflects readable storage only. */ }
    setConfirm('');
    setMessage('已重設進度，可重新出發。');
    window.dispatchEvent(new Event(walkChangeEvent));
  }
  if (entries === null) return <p role="status">正在讀取此裝置已儲存的路線…</p>;
  if (!entries.length) return <p>此裝置暫未儲存路線。開啟一條路線並儲存後，會在此顯示進度。</p>;
  return <><ul className="os-saved-walks">{entries.map(({plan, visited, total, complete, nextStop}) => <li key={plan.id}>
    <p className="os-saved-market">{walks.find(walk => walk.id === plan.id)?.market}</p>
    <h2><Link href={walks.find(walk => walk.id === plan.id)?.href ?? '#'}>{plan.title}</Link></h2>
    <p role="status">{complete ? '已走完整條路線' : `已到訪 ${visited} / ${total} 站`}</p>
    {nextStop && <p>下一站：{nextStop}</p>}
    <div className="k-actions">
      <Link className="k-btn" href={walks.find(walk => walk.id === plan.id)?.href ?? '#'}>繼續這條路線</Link>
      {visited > 0 && <button type="button" className="k-btn" onClick={() => restart(plan.id)}>重新開始這條路線</button>}
      {confirm === plan.id
        ? <><button type="button" className="k-btn primary" onClick={() => remove(plan.id)}>確認移除</button><button type="button" className="k-btn" onClick={() => setConfirm('')}>保留路線</button></>
        : <button type="button" className="k-btn" onClick={() => remove(plan.id)}>移除已儲存路線</button>}
    </div>
  </li>)}</ul>
  {message && <p role="status">{message}</p>}</>;
}
