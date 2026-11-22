'use client';
import {useState} from 'react';

const nativeShareTimeoutMs = 2000;

/** Native share on phones, clipboard copy otherwise, with a bounded native attempt. */
export function WalkShare({href, title}:{href:string; title:string}) {
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState(false);
  const [fallback, setFallback] = useState('');
  async function share() {
    const url = new URL(href, window.location.origin).href;
    setStatus('');
    setFallback('');
    setFailed(false);
    if (typeof navigator.share === 'function') {
      try {
        const outcome = await Promise.race([
          navigator.share({title, url}).then(() => 'shared' as const, error => { throw error; }),
          new Promise<'timeout'>(resolve => setTimeout(() => resolve('timeout'), nativeShareTimeoutMs)),
        ]);
        if (outcome === 'shared') { setStatus('已開啟分享選單。'); return; }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') { setStatus('已取消分享。'); return; }
      }
    }
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard');
      await navigator.clipboard.writeText(url);
      setStatus('已複製路線連結。');
    } catch {
      setFailed(true);
      setFallback(url);
      setStatus('未能自動複製，請長按選取網址。');
    }
  }
  return <div className="os-walk-share">
    <button type="button" className="k-btn" onClick={() => void share()}>分享路線</button>
    {status && <p role={failed ? 'alert' : 'status'}>{status}</p>}
    {fallback && <input readOnly aria-label="路線連結" value={fallback} onFocus={event => event.currentTarget.select()} />}
  </div>;
}
