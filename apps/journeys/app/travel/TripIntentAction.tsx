'use client';

import {useEffect, type MouseEvent} from 'react';
import {referralSource} from '../../lib/discovery-metrics/referral';
import {hasJourneyConsent, startJourneyFlow} from '../../lib/journey-flow/client';
import {makeTripIntentHref, type TripIntentContext} from '../../lib/journey-flow/contracts';

type Props = {
  context: TripIntentContext;
  label: string;
  className?: string;
  measurementEnabled?: boolean;
};

export function TripIntentTrackingCleanup() {
  useEffect(() => {
    hasJourneyConsent();
    window.addEventListener('pageshow', hasJourneyConsent);
    return () => window.removeEventListener('pageshow', hasJourneyConsent);
  }, []);
  return null;
}

export function TripIntentAction({context, label, className, measurementEnabled = false}: Props) {
  const href = makeTripIntentHref(context.locale, context);
  if (!href.includes('?')) return null;

  async function startFlow(event: MouseEvent<HTMLAnchorElement>) {
    if (!hasJourneyConsent() || !measurementEnabled || event.defaultPrevented ||
        event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    event.preventDefault();
    await startJourneyFlow(context, referralSource(document.referrer) ?? 'unknown');
    window.location.assign(href);
  }

  return <a className={className} href={href} onClick={startFlow}>{label}</a>;
}
