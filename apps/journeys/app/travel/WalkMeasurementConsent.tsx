'use client';
import {useEffect, useState} from 'react';

const storageKey = 'kinnso.analytics.consent.v1';
const journeyKey = 'kinnso.analytics.journey.v1';
const versionKey = 'kinnso.analytics.consent-version.v1';

/** The walk page is a traveller surface, so the measurement choice belongs here too. */
export function WalkMeasurementConsent({enabled}: {enabled: boolean}) {
 const [decision, setDecision] = useState<'unknown' | 'accepted' | 'denied'>('unknown');
 const [busy, setBusy] = useState(false);
 useEffect(() => {
  if (!enabled) return;
  try { setDecision(localStorage.getItem(storageKey) === 'accepted' ? 'accepted' : localStorage.getItem(storageKey) === 'denied' ? 'denied' : 'unknown'); } catch { setDecision('unknown'); }
 }, [enabled]);
 async function choose(value: boolean) {
  if (busy) return;
  setBusy(true);
  try {
   if (!value) {
    setDecision('denied');
    try { localStorage.setItem(storageKey, 'denied'); localStorage.removeItem(journeyKey); localStorage.removeItem(versionKey); } catch {}
    return;
   }
   const response = await fetch('/api/telemetry/consent', {method: 'POST', headers: {'Content-Type': 'application/json'},
     body: JSON.stringify({accepted: true}), signal: AbortSignal.timeout(5000)});
   if (!response.ok) return;
   localStorage.setItem(storageKey, 'accepted');
   localStorage.setItem(journeyKey, crypto.randomUUID());
   localStorage.setItem(versionKey, 'v1:' + (Date.now() + 7 * 86400000));
   setDecision('accepted');
  } finally {
   setBusy(false);
  }
 }
 if (!enabled) return null;
 return <aside className="k-card" aria-label="量測選擇">
  <p>{decision === 'unknown' ? '允許匿名活動次數與效能量測？不包括私人行程文字及訊息。' : '你可以更改量測選擇。'}</p>
  {decision !== 'accepted' && <button type="button" className="k-btn" disabled={busy} onClick={() => void choose(true)}>允許量測</button>}
  {decision !== 'denied' && <button type="button" className="k-btn" disabled={busy} onClick={() => void choose(false)}>拒絕量測</button>}
 </aside>;
}
