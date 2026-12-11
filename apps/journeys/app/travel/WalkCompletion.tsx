'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { readCompletionDate, walkChangeEvent, walkProgress } from '../../lib/walks/device-walks';
import { noteCount } from '../../lib/walks/stop-notes';
import { walkRecapText } from '../../lib/walks/walk-sheet';
import type { Walk } from '../../lib/walks/plans';

/** Shown only once every stop of the saved walk is marked on this device. */
export function WalkCompletion({ walk, hubHref }: { walk: Walk; hubHref: string }) {
  const [state, setState] = useState<{ complete: boolean; done: string | null; notes: number }>({ complete: false, done: null, notes: 0 });
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        setState({
          complete: walkProgress(walk, key => localStorage.getItem(key)).complete,
          done: readCompletionDate(key => localStorage.getItem(key), walk.id),
          notes: noteCount([walk], key => localStorage.getItem(key))[walk.id] ?? 0,
        });
      } catch { setState({ complete: false, done: null, notes: 0 }); }
    };
    read();
    window.addEventListener('storage', read);
    window.addEventListener(walkChangeEvent, read);
    return () => {
      window.removeEventListener('storage', read);
      window.removeEventListener(walkChangeEvent, read);
    };
  }, [walk]);
  if (!state.complete) return null;
  async function copyRecap() {
    setStatus('');
    setFailed(false);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard');
      await navigator.clipboard.writeText(walkRecapText(walk, state.done, state.notes));
      setStatus('已複製回顧。');
    } catch { setFailed(true); setStatus('未能複製回顧，請改用列印路線。'); }
  }
  return <div className="os-walk-complete">
    <p role="status">已完成這條路線{state.done ? ` · 完成於 ${state.done.slice(0, 10)}` : ''}{state.notes > 0 ? ` · 筆記 ${state.notes} 則` : ''}</p>
    <div className="k-actions">
      <button type="button" className="k-btn" onClick={() => void copyRecap()}>複製回顧</button>
      <Link className="k-btn" href={hubHref}>查看我的其他路線</Link>
    </div>
    {status && <p role={failed ? 'alert' : 'status'}>{status}</p>}
  </div>;
}
