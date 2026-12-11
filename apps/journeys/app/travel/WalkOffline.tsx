'use client';
import {useEffect, useState, useSyncExternalStore} from 'react';
import {walkChangeEvent, walkStorageKey} from '../../lib/walks/device-walks';

function subscribe(update: () => void) {
  window.addEventListener(walkChangeEvent, update);
  window.addEventListener('storage', update);
  return () => {
    window.removeEventListener(walkChangeEvent, update);
    window.removeEventListener('storage', update);
  };
}

export function WalkOffline({walkId, href}:{walkId:string; href:string}) {
  const generation = useSyncExternalStore(subscribe, () => {
    try { return localStorage.getItem(walkStorageKey(walkId)); } catch { return null; }
  }, () => null);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const reconnect = () => retry(n => n + 1);
    window.addEventListener('online', reconnect);
    return () => window.removeEventListener('online', reconnect);
  }, []);
  const [result, setResult] = useState<{key:string; ok:boolean; withdrawn:boolean} | null>(null);
  const key = JSON.stringify([href, generation, attempt]);

  useEffect(() => {
    if (!generation || !('serviceWorker' in navigator)) return;
    setResult(null);
    let finished = false;
    const channel = new MessageChannel();
    const requestId = crypto.randomUUID();
    function finish(ok: boolean, withdrawn = false) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      channel.port1.close();
      setResult({key, ok, withdrawn});
    }
    const timer = setTimeout(() => finish(false), 30000);
    channel.port1.onmessage = ({data}) => {
      if (data?.type === 'walk-prepared' && data.walkId === walkId && data.requestId === requestId) finish(data.ok === true, data.withdrawn === true);
    };
    async function prepare() {
      const verifyOnly = !navigator.onLine;
      if (!verifyOnly) await navigator.serviceWorker.register('/sw.js');
      else if (!await navigator.serviceWorker.getRegistration(href)) return finish(false);
      const {active} = await navigator.serviceWorker.ready;
      if (finished) return;
      if (!active) return finish(false);
      // Include chunks loaded by hydration in addition to the worker's fresh HTML and stylesheets.
      const assets = performance.getEntriesByType('resource').map(entry => new URL(entry.name, location.href))
        .filter(url => url.origin === location.origin && url.pathname.startsWith('/_next/static/')).map(url => url.href);
      active.postMessage({type:'prepare-walk', href, walkId, requestId, verifyOnly, assets}, [channel.port2]);
    }
    void prepare().catch(() => finish(false));
    return () => {
      finished = true;
      clearTimeout(timer);
      channel.port1.close();
      channel.port2.close();
    };
  }, [generation, href, walkId, key]);

  if (!generation || !('serviceWorker' in navigator)) return null;
  if (result?.key === key && result.withdrawn) return <p role="alert">這條路線已停止提供。請停止跟隨此頁的指引。<a href={href}>查看路線狀態</a></p>;
  const status = result?.key === key ? result.ok : undefined;
  return <div className="os-walk-offline">
    <p role="status">{status === undefined ? '正在準備離線閱讀…' : status ? '已儲存離線副本，可在沒有網絡時閱讀。' : '未能準備離線副本。'}</p>
    {status === false && <button type="button" className="k-btn" onClick={() => retry(n => n + 1)}>重新準備離線副本</button>}
  </div>;
}
