'use client';
import {useCallback, useEffect, useRef, useState} from 'react';
import {useReportWebVitals} from 'next/web-vitals';
import {useApp} from './ui';
import {
  analyticsConsentDecisionKey, analyticsConsentSessionKey, analyticsConsentVersionKey, readConsent, readJourneyConsent,
} from '../../lib/telemetry/events';
import {flowIdForWithdrawal} from '../../lib/journey-flow/client';
import {analyticsConsentMaxAge, clearJourneyTracking, journeyConsentVersion, journeyConsentWithdrawalKey} from '../../lib/journey-flow/consent';

type Withdrawal = 'withdrawing' | 'withdrawal-failed';
type Decision = 'legacy' | 'unavailable' | 'unknown' | 'accepted' | 'denied' | Withdrawal;
type LegacyAllow = {session: string; followsDenial: boolean};
type PendingAllows = {sessions: string[]; correctionNeeded?: boolean};
const requestTimeout = 5000;
const legacyAllowKey = 'kinnso.analytics.v1-allow-pending';

let withdrawal: {status: Withdrawal; markerStored: boolean} | null = null;
let consentWriteQueue = Promise.resolve();
const listeners = new Set<() => void>();

function readPendingWithdrawal() {
  try { return localStorage.getItem(journeyConsentWithdrawalKey) !== null; }
  catch { return undefined; }
}

function storePendingWithdrawal() {
  try {
    if (localStorage.getItem(journeyConsentWithdrawalKey) === null) localStorage.setItem(journeyConsentWithdrawalKey, '1');
    return true;
  } catch { return false; }
}

function withdrawalRequestRemaining() {
  try {
    const remaining = Number(localStorage.getItem(journeyConsentWithdrawalKey)) - Date.now();
    return remaining > 0 && remaining <= requestTimeout ? remaining : 0;
  } catch { return 0; }
}

function beginWithdrawalRequest() {
  const deadline = String(Date.now() + requestTimeout);
  try {
    localStorage.setItem(journeyConsentWithdrawalKey, deadline);
    return deadline;
  } catch { return '1'; }
}

function finishWithdrawalRequest(marker: string, confirmed: boolean) {
  if (localStorage.getItem(journeyConsentWithdrawalKey) !== marker) return;
  if (confirmed) localStorage.removeItem(journeyConsentWithdrawalKey);
  else localStorage.setItem(journeyConsentWithdrawalKey, '1');
}

function notify() {
  for (const sync of listeners) sync();
}

function pendingAllows(): PendingAllows {
  const stored = localStorage.getItem(legacyAllowKey);
  if (!stored?.startsWith('{')) return {sessions: stored ? [stored] : []};
  try {
    const pending = JSON.parse(stored);
    if (Array.isArray(pending.sessions)) return pending;
  } catch {}
  return {sessions: []};
}

function currentAllow(allow: LegacyAllow) {
  return pendingAllows().sessions.includes(allow.session) &&
    (allow.followsDenial || localStorage.getItem(analyticsConsentDecisionKey) !== 'denied');
}

function finishLegacyAllow(allow: LegacyAllow, confirmed: boolean) {
  const pending = pendingAllows();
  const index = pending.sessions.indexOf(allow.session);
  const grant = readConsent(localStorage);
  const published = grant.consent === 'accepted' && grant.anonymousSessionId === allow.session;
  if (published && index >= 0) {
    pending.sessions.splice(0, index + 1);
    pending.correctionNeeded = false;
  } else {
    if (index >= 0) pending.sessions.splice(index, 1);
    if (confirmed && (published || localStorage.getItem(analyticsConsentDecisionKey) === 'denied')) {
      pending.correctionNeeded = true;
    }
  }
  if (pending.sessions.length) {
    localStorage.setItem(legacyAllowKey, JSON.stringify(pending));
    return;
  }
  localStorage.removeItem(legacyAllowKey);
  if (!pending.correctionNeeded || readPendingWithdrawal() !== false) return;
  if (withdrawal) withdrawal.markerStored = storePendingWithdrawal();
  else void choose('withdraw', false);
}

function clearLocalConsent() {
  try { localStorage.setItem(analyticsConsentDecisionKey, 'denied'); }
  catch { /* Still remove tracking data. */ }
  try { localStorage.removeItem(legacyAllowKey); } catch {}
  try {
    clearJourneyTracking(localStorage);
    localStorage.removeItem(analyticsConsentSessionKey);
    localStorage.removeItem(analyticsConsentVersionKey);
  } catch { /* Keep withdrawal pending in this document. */ }
}

async function choose(choice: 'allow' | 'withdraw' | 'retry', journeyMeasurementEnabled: boolean) {
  const accepted = choice === 'allow';
  if (choice === 'retry' && (!withdrawal || withdrawal.markerStored) && readPendingWithdrawal() === false) {
    notify();
    return;
  }
  if (withdrawal?.status === 'withdrawing' || (accepted && (withdrawal || readPendingWithdrawal() !== false))) return;

  let legacyAllow: LegacyAllow | undefined;
  if (accepted && !journeyMeasurementEnabled) {
    try {
      if (readJourneyConsent(localStorage)) return;
      legacyAllow = {
        followsDenial: localStorage.getItem(analyticsConsentDecisionKey) === 'denied',
        session: crypto.randomUUID(),
      };
      const pending = pendingAllows();
      pending.sessions.push(legacyAllow.session);
      localStorage.setItem(legacyAllowKey, JSON.stringify(pending));
    } catch { return; }
  }
  let existingGrant = false;
  try {
    existingGrant = !accepted && (!!readPendingWithdrawal() || readConsent(localStorage).consent === 'accepted');
  } catch { /* Withdrawal can still proceed through the lock. */ }
  const flowId = accepted ? undefined : flowIdForWithdrawal();
  if (!accepted) {
    withdrawal = {status: 'withdrawing', markerStored: storePendingWithdrawal()};
    clearLocalConsent();
    notify();
  }

  consentWriteQueue = consentWriteQueue.then(async () => {
    let posting: string | undefined;
    const postChoice = async () => {
      if (accepted) {
        if (withdrawal || readPendingWithdrawal() !== false || readJourneyConsent(localStorage)) return false;
        if (legacyAllow && !currentAllow(legacyAllow)) return false;
      } else {
        if ((withdrawal?.markerStored && readPendingWithdrawal() === false) || withdrawalRequestRemaining()) {
          withdrawal = null;
          return false;
        }
        posting = beginWithdrawalRequest();
        // An older grant may have finished writing as withdrawal was requested.
        clearLocalConsent();
      }

      const response = await fetch('/api/telemetry/consent', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify(accepted && !journeyMeasurementEnabled
          ? {accepted:true}
          : {accepted, version:journeyConsentVersion, ...(flowId ? {flowId} : {})}),
        keepalive:true, signal:AbortSignal.timeout(requestTimeout),
      });
      return response.ok;
    };
    const applyChoice = async () => {
      const confirmed = await postChoice().catch(() => false);
      if (posting) {
        if (confirmed) withdrawal = null;
        finishWithdrawalRequest(posting, confirmed);
        return;
      }
      try {
        if (!accepted || !confirmed || withdrawal || readPendingWithdrawal() !== false) return;
        if (legacyAllow && !currentAllow(legacyAllow)) return;
        localStorage.setItem(analyticsConsentSessionKey, legacyAllow?.session ?? crypto.randomUUID());
        localStorage.setItem(analyticsConsentVersionKey,
          (journeyMeasurementEnabled ? journeyConsentVersion : 'v1') + ':' + (Date.now() + analyticsConsentMaxAge * 1000));
        localStorage.setItem(analyticsConsentDecisionKey, 'accepted');
      } finally {
        if (legacyAllow) finishLegacyAllow(legacyAllow, confirmed);
      }
    };
    if (navigator.locks) {
      let entered = false;
      try {
        await navigator.locks.request(journeyConsentWithdrawalKey, () => {
          entered = true;
          return applyChoice();
        });
      } catch {
        if (!entered && (existingGrant || !journeyMeasurementEnabled)) await applyChoice();
      }
    } else if (existingGrant || !journeyMeasurementEnabled) await applyChoice();
  }).catch(() => { /* An unavailable lock, storage or network leaves consent unconfirmed. */ });
  await consentWriteQueue;
  if (!accepted && withdrawal) withdrawal.status = 'withdrawal-failed';
  notify();
}

export function TelemetryConsent({enabled, fieldEnabled, journeyMeasurementEnabled = true}: {
  enabled: boolean; fieldEnabled: boolean; journeyMeasurementEnabled?: boolean;
}) {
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
        analyticsConsentVersionKey, journeyConsentWithdrawalKey].includes(event.key)) return;
      clearTimeout(expiryTimer);
      const sharedPending = readPendingWithdrawal();
      // Another document can confirm a shared withdrawal while our request is in flight.
      if (withdrawal?.status === 'withdrawal-failed' && withdrawal.markerStored && sharedPending === false) {
        withdrawal = null;
      }
      const remaining = sharedPending ? withdrawalRequestRemaining() : 0;
      const pending = remaining ? 'withdrawing' : withdrawal?.status ?? (sharedPending ? 'withdrawal-failed' : null);
      if (remaining) expiryTimer = setTimeout(sync, remaining);
      try {
        const stored = localStorage.getItem(analyticsConsentDecisionKey);
        const now = Date.now();
        const journeyAccepted = readJourneyConsent(localStorage, now);
        const [version, expiry] = localStorage.getItem(analyticsConsentVersionKey)?.split(':') ?? [];
        if (journeyAccepted) {
          if (!remaining) expiryTimer = setTimeout(sync, Number(expiry) - now);
        } else {
          clearJourneyTracking(localStorage);
          if (version === journeyConsentVersion && Number(expiry) <= now) {
            localStorage.removeItem(analyticsConsentSessionKey);
            localStorage.removeItem(analyticsConsentVersionKey);
          }
        }
        const legacy = version === 'v1' && readConsent(localStorage,now).consent === 'accepted';
        const current = journeyAccepted ? 'accepted' :
          legacy ? (journeyMeasurementEnabled && navigator.locks ? 'legacy' : 'accepted') :
          journeyMeasurementEnabled ? (navigator.locks ? stored === 'denied' ? 'denied' : 'unknown' : 'unavailable') :
          stored === 'denied' ? 'denied' : 'unknown';
        setDecision(pending ?? current);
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
  }, [enabled, journeyMeasurementEnabled]);

  if (!enabled || decision === 'unavailable') return null;
  const pending = decision === 'withdrawing' || decision === 'withdrawal-failed';
  const copy = journeyMeasurementEnabled
    ? t(
      'With your permission, we collect anonymous activity counts and performance measurements. We also use a pseudonymous identifier to count planning steps across public pages and your signed-in session for up to seven days. If you also allow referral counts, we include the search engine or AI service that referred you. Private trip text and messages are excluded. You can withdraw permission at any time.',
      '經你同意後，我們會匿名統計活動次數及量測效能，並使用假名識別碼統計你在公開頁面及登入後的行程規劃步驟，最長七天。如你亦允許統計流量來源，我們會記錄引薦你的搜尋引擎或 AI 服務。不包括私人行程文字及訊息。你可隨時撤回同意。',
    )
    : decision === 'unknown'
      ? t(
        'Allow anonymous activity counts and performance measurements? Private trip text and messages are excluded.',
        '允許匿名活動次數與效能量測？不包括私人行程文字及訊息。',
      )
      : t('You can change your measurement preference.', '你可以更改量測選擇。');
  return <aside className="k-card" aria-label={t('Measurement preference', '量測選擇')}>
    <p>{copy}</p>
    {!pending && decision !== 'accepted' && <button type="button" className="k-btn" onClick={() => void choose('allow', journeyMeasurementEnabled)}>{t('Allow measurement', '允許量測')}</button>}
    {!pending && decision !== 'denied' && <button type="button" className="k-btn" onClick={() => void choose('withdraw', journeyMeasurementEnabled)}>
      {decision === 'accepted' || decision === 'legacy' ? t('Withdraw permission', '撤回同意') : t('Decline measurement', '拒絕量測')}
    </button>}
    {decision === 'withdrawing' && <p role="status">{t('Withdrawing measurement permission…', '正在撤回量測同意…')}</p>}
    {decision === 'withdrawal-failed' && <>
      <p role="alert">{t('The server couldn’t confirm withdrawal. Please try again.', '伺服器未能確認已撤回同意，請重試。')}</p>
      <button type="button" className="k-btn" onClick={() => void choose('retry', journeyMeasurementEnabled)}>{t('Retry withdrawal', '重試撤回')}</button>
    </>}
  </aside>;
}
