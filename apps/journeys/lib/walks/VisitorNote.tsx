'use client';
import {useCallback, useSyncExternalStore} from 'react';
import type {ShopNote} from './plans';

export function VisitorNote({value, locale}: {value: ShopNote; locale: string}) {
  const deadline = Date.parse(value.expiresAt);
  const subscribe = useCallback((changed: () => void) => {
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const remaining = deadline - Date.now();
      if (remaining > 0) timer = setTimeout(schedule, Math.min(remaining, 2147483647));
      else changed();
    }
    schedule();
    window.addEventListener('pageshow', changed);
    document.addEventListener('visibilitychange', changed);
    return () => { clearTimeout(timer); window.removeEventListener('pageshow', changed); document.removeEventListener('visibilitychange', changed); };
  }, [deadline]);
  const current = useSyncExternalStore(subscribe, () => deadline > Date.now(), () => false);
  if (!current) return null;
  const until = new Intl.DateTimeFormat(locale, {timeZone:'Asia/Hong_Kong', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', year:'numeric', hour12:false}).format(deadline);
  return <div className="os-shop-note"><strong>{value.branchName}</strong><p>{value.note}</p>
    <small>{locale === 'en' ? 'Branch update valid until ' : '分店消息有效至 '}<time dateTime={value.expiresAt}>{until} (UTC+8)</time></small></div>;
}
