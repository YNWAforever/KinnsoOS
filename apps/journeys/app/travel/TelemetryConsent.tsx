'use client';
import {useCallback, useEffect, useRef, useState} from 'react';
import {useReportWebVitals} from 'next/web-vitals';
import {useApp} from './ui';
import {
  analyticsConsentDecisionKey, analyticsConsentSessionKey, analyticsConsentVersionKey, readConsent, readJourneyConsent,
} from '../../lib/telemetry/events';
import {analyticsConsentMaxAge, clearJourneyTracking, journeyConsentVersion} from '../../lib/journey-flow/consent';

type Withdrawal = 'withdrawing' | 'withdrawal-failed';
type Decision = 'unknown' | 'accepted' | 'denied' | Withdrawal;
const withdrawalPendingKey = 'kinnso.analytics.withdrawal-pending';
const allowPendingKey = 'kinnso.analytics.allow-pending';
const requestTimeout = 5000;

// Keep consent writes in order even when navigation replaces the notice.
let writes = Promise.resolve();
let intent = 0;
let allowInFlight = false;
let withdrawal: {status: Withdrawal; markerStored: boolean} | null = null;
const listeners = new Set<() => void>();

function readPendingWithdrawal() {
  try { return localStorage.getItem(withdrawalPendingKey) !== null; }
  catch { return undefined; }
}

function storePendingWithdrawal() {
  try {
    localStorage.setItem(withdrawalPendingKey, '1');
    return true;
  } catch { return false; }
}

// Only an Allow after denial can supersede a corrective POST. Publish its
// deadline even with Web Locks, since the other tab may fail to acquire one.
function pendingAllowTime() {
  try {
    const deadline = localStorage.getItem(allowPendingKey);
    const remaining = Number(deadline) - Date.now();
    if (remaining > 0 && remaining <= 2 * requestTimeout) return remaining;
    if (deadline) localStorage.removeItem(allowPendingKey);
  } catch { /* No shared storage. */ }
  return 0;
}

async function waitForPendingAllow() {
  while (true) {
    const remaining = pendingAllowTime();
    if (!remaining) return;
    await new Promise<void>(resolve => {
      // A closed tab may never signal completion. Wait beyond the fetch timeout.
      const timer = setTimeout(done, remaining);
      function done() {
        clearTimeout(timer);
        window.removeEventListener('storage', changed);
        resolve();
      }
      function changed(event: StorageEvent) {
        if (event.key === allowPendingKey || event.key === null) done();
      }
      window.addEventListener('storage', changed);
      if (!pendingAllowTime()) done();
    });
  }
}

function clearPendingWithdrawal() {
  try { localStorage.removeItem(withdrawalPendingKey); }
  catch { /* The server has confirmed the decision. */ }
}

function notify() {
  for (const sync of listeners) sync();
}

function choose(accepted: boolean, sharedWithdrawal = false) {
  if (withdrawal?.status === 'withdrawing' || (accepted && (withdrawal || readPendingWithdrawal()))) return;
  const own = ++intent;
  const followsAllow = !accepted && allowInFlight;

  if (!accepted) {
    withdrawal = {status: 'withdrawing', markerStored: sharedWithdrawal};
    // The initiating document already published a shared withdrawal.
    if (!sharedWithdrawal) {
      try { localStorage.setItem(analyticsConsentDecisionKey, 'denied'); }
      catch { /* Still remove any tracking data. */ }
      try {
        clearJourneyTracking(localStorage);
        localStorage.removeItem(analyticsConsentSessionKey);
        localStorage.removeItem(analyticsConsentVersionKey);
        withdrawal.markerStored = storePendingWithdrawal();
      } catch { /* Keep withdrawal pending in this document. */ }
    }
    notify();
  }

  const write = async () => {
    if (own !== intent) return;
    if (followsAllow && withdrawal) {
      await waitForPendingAllow();
      const canRegrant = withdrawal.markerStored && readPendingWithdrawal() === false;
      if (canRegrant && readJourneyConsent(localStorage)) {
        withdrawal = null;
        notify();
        return;
      }
      // Claim withdrawal before the final check. An Allow that raced this
      // claim either published its deadline first or will see our marker.
      withdrawal.markerStored = storePendingWithdrawal();
      if (canRegrant) {
        await waitForPendingAllow();
        if (readJourneyConsent(localStorage)) {
          clearPendingWithdrawal();
          withdrawal = null;
          notify();
          return;
        }
      }
    }

    let deadline: string | undefined;
    if (accepted) {
      try {
        if (localStorage.getItem(analyticsConsentDecisionKey) === 'denied') {
          if (pendingAllowTime()) return;
          deadline = String(Date.now() + 2 * requestTimeout);
          localStorage.setItem(allowPendingKey, deadline);
        }
      } catch {
        // Do not send a re-grant if the other tab cannot see its deadline.
        if (deadline) return;
      }
    }
    function releaseAllow() {
      try {
        if (deadline && localStorage.getItem(allowPendingKey) === deadline) localStorage.removeItem(allowPendingKey);
      } catch { /* Other tabs ignore expired deadlines. */ }
    }
    if (accepted && readPendingWithdrawal()) {
      releaseAllow();
      notify();
      return;
    }
    let confirmed = false;
    allowInFlight = accepted;
    try {
      const response = await fetch('/api/telemetry/consent', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({accepted, version:journeyConsentVersion}),
        keepalive:true, signal:AbortSignal.timeout(requestTimeout),
      });
      confirmed = response.ok;
    } catch { /* A failed request leaves the server decision unconfirmed. */ }
    allowInFlight = false;
    if (own !== intent) {
      releaseAllow();
      return;
    }

    if (!accepted) {
      if (confirmed) {
        withdrawal = null;
        clearPendingWithdrawal();
      } else if (withdrawal) {
        withdrawal.status = 'withdrawal-failed';
      }
    } else if (confirmed) {
      try {
        if (deadline && localStorage.getItem(allowPendingKey) !== deadline) return;
        localStorage.setItem(analyticsConsentSessionKey, crypto.randomUUID());
        localStorage.setItem(analyticsConsentVersionKey, journeyConsentVersion + ':' + (Date.now() + analyticsConsentMaxAge * 1000));
        localStorage.setItem(analyticsConsentDecisionKey, 'accepted');
      } catch { /* A browser without usable storage cannot join planning steps. */ }
    }
    releaseAllow();
    notify();
  };

  writes = writes.then(async () => {
    if (!accepted && !followsAllow) return write();
    // Allows can overlap. A corrective denial must wait for any newer Allow
    // to publish its result, then check storage while it has exclusive access.
    let started = false;
    try {
      if (navigator.locks) {
        await navigator.locks.request(withdrawalPendingKey, {mode: accepted ? 'shared' : 'exclusive'}, () => {
          started = true;
          return write();
        });
        return;
      }
    } catch (error) {
      if (started) throw error;
      // Storage restrictions can also prevent acquiring a Web Lock.
    }
    return write();
  });
}

export function TelemetryConsent({enabled, fieldEnabled}: {enabled: boolean; fieldEnabled: boolean}) {
  const t = useApp()?.t ?? ((_en: string, zh: string) => zh);
  const [decision, setDecision] = useState<Decision>('unknown');
  const seen = useRef(new Set<string>());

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

  useEffect(() => {
    if (!enabled) return;
    let expiryTimer: ReturnType<typeof setTimeout> | undefined;
    function sync(event?: StorageEvent) {
      if (event?.key && ![analyticsConsentDecisionKey, analyticsConsentSessionKey,
        analyticsConsentVersionKey, withdrawalPendingKey].includes(event.key)) return;
      clearTimeout(expiryTimer);
      const sharedPending = readPendingWithdrawal();
      // Another document can confirm a shared withdrawal while our request is in flight.
      if (withdrawal?.status === 'withdrawal-failed' && withdrawal.markerStored && sharedPending === false) {
        withdrawal = null;
      }
      const pending = withdrawal?.status ?? (sharedPending ? 'withdrawal-failed' : null);
      try {
        const stored = localStorage.getItem(analyticsConsentDecisionKey);
        if ((sharedPending || allowInFlight) && event?.key === analyticsConsentDecisionKey && event.newValue === 'denied' && stored === 'denied') {
          choose(false, true);
          return;
        }
        const now = Date.now();
        const accepted = readJourneyConsent(localStorage, now);
        const [version, expiry] = localStorage.getItem(analyticsConsentVersionKey)?.split(':') ?? [];
        if (accepted) {
          expiryTimer = setTimeout(sync, Number(expiry) - now);
        } else {
          clearJourneyTracking(localStorage);
          if (version === journeyConsentVersion && Number(expiry) <= now) {
            localStorage.removeItem(analyticsConsentSessionKey);
            localStorage.removeItem(analyticsConsentVersionKey);
          }
        }
        setDecision(pending ?? (accepted ? 'accepted' : stored === 'denied' ? 'denied' : 'unknown'));
      } catch { setDecision(pending ?? 'unknown'); }
    }
    const restore = () => sync();
    listeners.add(sync);
    sync();
    window.addEventListener('storage', sync);
    window.addEventListener('pageshow', restore);
    return () => {
      clearTimeout(expiryTimer);
      listeners.delete(sync);
      window.removeEventListener('storage', sync);
      window.removeEventListener('pageshow', restore);
    };
  }, [enabled]);

  if (!enabled) return null;
  const pending = decision === 'withdrawing' || decision === 'withdrawal-failed';
  return <aside className="k-card" aria-label={t('Measurement preference', '量測選擇')}>
    <p>{t(
      'With your permission, we collect anonymous activity counts and performance measurements. We also use a pseudonymous identifier to count planning steps across public pages and your signed-in session for up to seven days. Private trip text and messages are excluded. You can withdraw permission at any time.',
      '經你同意後，我們會匿名統計活動次數及量測效能，並使用假名識別碼統計你在公開頁面及登入後的行程規劃步驟，最長七天。不包括私人行程文字及訊息。你可隨時撤回同意。',
    )}</p>
    {!pending && decision !== 'accepted' && <button type="button" className="k-btn" onClick={() => choose(true)}>{t('Allow measurement', '允許量測')}</button>}
    {!pending && decision !== 'denied' && <button type="button" className="k-btn" onClick={() => choose(false)}>
      {decision === 'accepted' ? t('Withdraw permission', '撤回同意') : t('Decline measurement', '拒絕量測')}
    </button>}
    {decision === 'withdrawing' && <p role="status">{t('Withdrawing measurement permission…', '正在撤回量測同意…')}</p>}
    {decision === 'withdrawal-failed' && <>
      <p role="alert">{t('The server couldn’t confirm withdrawal. Please try again.', '伺服器未能確認已撤回同意，請重試。')}</p>
      <button type="button" className="k-btn" onClick={() => choose(false)}>{t('Retry withdrawal', '重試撤回')}</button>
    </>}
  </aside>;
}
