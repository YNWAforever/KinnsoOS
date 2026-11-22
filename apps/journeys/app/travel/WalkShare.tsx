'use client';
import {useState} from 'react';

/** Native share on phones, clipboard copy elsewhere. The link is the canonical walk page. */
export function WalkShare({href, title}:{href:string; title:string}) {
  const [status, setStatus] = useState('');
  const [fallback, setFallback] = useState('');
  async function share() {
    const url = new URL(href, window.location.origin).href;
    setStatus('');
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({title, url});
        setStatus('已開啟分享選單。');
        return;
      }
      if (!navigator.clipboard?.writeText) throw new Error('clipboard');
      await navigator.clipboard.writeText(url);
      setStatus('已複製路線連結。');
    } catch {
      setFallback(url);
      setStatus('未能自動複製，請長按選取網址。');
    }
  }
  return <div className="os-walk-share">
    <button type="button" className="k-btn" onClick={() => void share()}>分享路線</button>
    {status && <p role="status">{status}</p>}
    {fallback && <input readOnly aria-label="路線連結" value={fallback} onFocus={event => event.currentTarget.select()} />}
  </div>;
}
