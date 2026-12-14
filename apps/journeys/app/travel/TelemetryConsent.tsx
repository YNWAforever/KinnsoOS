'use client';
import {useCallback, useEffect, useRef, useState} from 'react';
import {useReportWebVitals} from 'next/web-vitals';
import {useApp} from './ui';
import {
  analyticsConsentDecisionKey, analyticsConsentSessionKey, analyticsConsentVersionKey, readConsent, readJourneyConsent,
} from '../../lib/telemetry/events';
import {analyticsConsentMaxAge, clearJourneyTracking, journeyConsentVersion} from '../../lib/journey-flow/consent';

export function TelemetryConsent({enabled, fieldEnabled}: {enabled: boolean; fieldEnabled: boolean}) {
  const t = useApp()?.t ?? ((_en: string, zh: string) => zh);
  const [decision, setDecision] = useState<'unknown' | 'accepted' | 'denied'>('unknown');
  const seen = useRef(new Set<string>());
  const intent = useRef(0);
  const writes = useRef(Promise.resolve());

  const report = useCallback((metric: {name: string; value: number; id: string}) => {
    if (!enabled || !fieldEnabled || !['LCP', 'INP', 'CLS'].includes(metric.name) || seen.current.has(metric.id)) return;
    try { if (readConsent(localStorage).consent !== 'accepted') return; }
    catch { return; }
    seen.current.add(metric.id);
    void fetch('/api/telemetry/performance', {
      method:'POST', headers:{'Content-Type':'application/json', 'X-Kinnso-Analytics-Consent':'accepted'},
      body:JSON.stringify({requestId:crypto.randomUUID(), sample:{metric:metric.name, value:metric.value}}),
      keepalive:true,
    }).catch(() => {});
  }, [enabled, fieldEnabled]);
  useReportWebVitals(report);

  const choose = useCallback(async (accepted: boolean) => {
    const own = ++intent.current;
    if (!accepted) {
      setDecision('denied');
      try {
        clearJourneyTracking(localStorage);
        localStorage.removeItem(analyticsConsentVersionKey);
        localStorage.removeItem(analyticsConsentSessionKey);
        localStorage.setItem(analyticsConsentDecisionKey, 'denied');
      } catch { /* Still send the server withdrawal. */ }
    }

    // Serialize Set-Cookie responses so the last local decision wins.
    writes.current = writes.current.catch(() => {}).then(async () => {
      if (own !== intent.current) return;
      const response = await fetch('/api/telemetry/consent', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({accepted, version:journeyConsentVersion}),
        keepalive:true, signal:AbortSignal.timeout(5000),
      }).catch(() => null);
      if (!response?.ok || !accepted || own !== intent.current) return;

      try {
        localStorage.setItem(analyticsConsentSessionKey, crypto.randomUUID());
        localStorage.setItem(analyticsConsentVersionKey, journeyConsentVersion + ':' + (Date.now() + analyticsConsentMaxAge * 1000));
        localStorage.setItem(analyticsConsentDecisionKey, 'accepted');
        setDecision('accepted');
      } catch { /* A browser without usable storage cannot join planning steps. */ }
    });
    await writes.current;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    function sync(event?: StorageEvent) {
      if (event?.key && ![analyticsConsentDecisionKey, analyticsConsentSessionKey, analyticsConsentVersionKey].includes(event.key)) return;
      try {
        const stored = localStorage.getItem(analyticsConsentDecisionKey);
        if (event && stored === 'denied' && event.key === analyticsConsentDecisionKey) {
          void choose(false);
          return;
        }
        const accepted = readJourneyConsent(localStorage);
        if (!accepted) clearJourneyTracking(localStorage);
        setDecision(accepted ? 'accepted' : stored === 'denied' ? 'denied' : 'unknown');
      } catch { setDecision('unknown'); }
    }
    const restore = () => sync();
    sync();
    window.addEventListener('storage', sync);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('pageshow', restore);
    };
  }, [choose, enabled]);

  if (!enabled) return null;
  return <aside className="k-card" aria-label={t('Measurement preference', '量測選擇')}>
    <p>{t(
      'With your permission, we collect anonymous activity counts and performance measurements. We also use a pseudonymous identifier to count planning steps across public pages and your signed-in session for up to seven days. Private trip text and messages are excluded. You can withdraw permission at any time.',
      '經你同意後，我們會匿名統計活動次數及量測效能，並使用假名識別碼統計你在公開頁面及登入後的行程規劃步驟，最長七天。不包括私人行程文字及訊息。你可隨時撤回同意。',
    )}</p>
    {decision !== 'accepted' && <button type="button" className="k-btn" onClick={() => void choose(true)}>{t('Allow measurement', '允許量測')}</button>}
    {decision !== 'denied' && <button type="button" className="k-btn" onClick={() => void choose(false)}>
      {decision === 'accepted' ? t('Withdraw permission', '撤回同意') : t('Decline measurement', '拒絕量測')}
    </button>}
  </aside>;
}
