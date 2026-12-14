'use client';

import {useEffect, type MouseEvent} from 'react';
import {referralSource} from '../../lib/discovery-metrics/referral';
import {clearJourneyTracking, journeyConsentWithdrawalKey, journeyTrackingKeys} from '../../lib/journey-flow/consent';
import {makeTripIntentHref, type TripIntentContext} from '../../lib/journey-flow/contracts';
import {analyticsConsentVersionKey, readJourneyConsent} from '../../lib/telemetry/events';

type Props = {
  context: TripIntentContext;
  label: string;
  className?: string;
  measurementEnabled?: boolean;
};

function mayStartFlow() {
  try {
    if (localStorage.getItem(journeyConsentWithdrawalKey) === null && readJourneyConsent(localStorage)) return true;
    clearJourneyTracking(localStorage);
    return false;
  } catch {
    return false;
  }
}

export function TripIntentTrackingCleanup() {
  useEffect(() => {
    mayStartFlow();
    window.addEventListener('pageshow', mayStartFlow);
    return () => window.removeEventListener('pageshow', mayStartFlow);
  }, []);
  return null;
}

export function TripIntentAction({context, label, className, measurementEnabled = false}: Props) {
  const href = makeTripIntentHref(context.locale, context);
  if (!href.includes('?')) return null;

  async function startFlow(event: MouseEvent<HTMLAnchorElement>) {
    if (!mayStartFlow() || !measurementEnabled || !navigator.locks || event.defaultPrevented ||
        event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    event.preventDefault();
    try {
      // Never wait behind a pending consent write. Recheck consent while holding the lock.
      await navigator.locks.request(journeyConsentWithdrawalKey, {ifAvailable: true}, lock => {
        if (!lock || !mayStartFlow()) return;
        const expiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
        const now = Date.now();
        if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return;
        const id = crypto.randomUUID();
        const source = referralSource(document.referrer) ?? 'unknown';
        localStorage.setItem(journeyTrackingKeys[0], JSON.stringify({
          id, context, source, createdAt: new Date(now).toISOString(), expiresAt,
        }));
        void fetch('/api/journey-flow', {
          method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
          referrerPolicy: 'no-referrer', keepalive: true, headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({flowId: id, stage: 'plan_started', context, source}),
        }).catch(() => {});
      });
    } catch { /* Measurement is optional. */ }
    window.location.assign(href);
  }

  return <a className={className} href={href} onClick={startFlow}>{label}</a>;
}
