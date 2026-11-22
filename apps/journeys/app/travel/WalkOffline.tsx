'use client';
import {useEffect, useState} from 'react';
import {isCacheableAsset, offlineWarmPlan, shouldWarmOffline} from '../../lib/walks/offline';
import {walkChangeEvent} from '../../lib/walks/device-walks';

type OfflineState = 'idle' | 'warming' | 'ready' | 'failed';

const warmTimeoutMs = 20000;

/** Warms an offline copy of a saved walk and waits for the copy before promising it. */
export function WalkOffline({walkId, href}:{walkId:string; href:string}) {
  const [state, setState] = useState<OfflineState>('idle');
  useEffect(() => {
    let cancelled = false;
    if (!('serviceWorker' in navigator)) return;
    const warm = async () => {
      if (!shouldWarmOffline((key: string) => localStorage.getItem(key), walkId)) {
        if (!cancelled) setState('idle');
        return;
      }
      if (!cancelled) setState('warming');
      try {
        const registration = await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
        const confirmed = new Promise<boolean>(resolve => {
          const timer = setTimeout(() => resolve(false), warmTimeoutMs);
          const onMessage = (event: MessageEvent) => {
            if (event.data?.type !== 'warm-complete') return;
            clearTimeout(timer);
            navigator.serviceWorker.removeEventListener('message', onMessage);
            resolve(true);
          };
          navigator.serviceWorker.addEventListener('message', onMessage);
        });
        const html = await (await fetch(href, {cache: 'reload'})).text();
        // Chunks loaded after the document (for example by hydration) are not in the HTML yet.
        const loaded = performance.getEntriesByType('resource')
          .map(entry => { try { return new URL(entry.name); } catch { return null; } })
          .filter((url): url is URL => Boolean(url && url.origin === location.origin && isCacheableAsset(url.pathname)))
          .map(url => url.pathname + url.search);
        registration.active?.postMessage({type: 'warm', urls: [...new Set([...offlineWarmPlan(href, html), ...loaded])]});
        const stored = await confirmed;
        if (!cancelled) setState(stored ? 'ready' : 'failed');
      } catch {
        if (!cancelled) setState('failed');
      }
    };
    void warm();
    window.addEventListener(walkChangeEvent, warm);
    return () => {
      cancelled = true;
      window.removeEventListener(walkChangeEvent, warm);
    };
  }, [walkId, href]);
  if (state === 'idle') return null;
  return <p className="os-walk-offline" role="status">
    {state === 'warming' ? '正在準備離線閱讀…' : state === 'ready' ? '已儲存離線副本，可在沒有網絡時閱讀。' : '未能準備離線副本。'}
  </p>;
}
