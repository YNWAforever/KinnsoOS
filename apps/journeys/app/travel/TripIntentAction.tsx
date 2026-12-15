'use client';

import {useEffect, type MouseEvent} from 'react';
import {planningSource} from '../../lib/discovery-metrics/referral';
import {hasJourneyConsent, startJourneyFlow} from '../../lib/journey-flow/client';
import {makeTripIntentHref, type TripIntentContext} from '../../lib/journey-flow/contracts';

type Props = {
  context: TripIntentContext;
  label: string;
  className?: string;
  measurementEnabled?: boolean;
};

export function TripIntentTrackingCleanup({measurementEnabled = true}: {measurementEnabled?: boolean} = {}) {
  useEffect(() => {
    if (!measurementEnabled) return;
    const check = () => hasJourneyConsent();
    check();
    window.addEventListener('pageshow', check);
    return () => window.removeEventListener('pageshow', check);
  }, [measurementEnabled]);
  return null;
}

export function TripIntentAction({context, label, className, measurementEnabled = false}: Props) {
  const href = makeTripIntentHref(context.locale, context);
  if (!href.includes('?')) return null;

  async function startFlow(event: MouseEvent<HTMLAnchorElement>) {
    if (!measurementEnabled || event.defaultPrevented ||
        event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!hasJourneyConsent()) return;

    event.preventDefault();
    await startJourneyFlow(context, planningSource);
    window.location.assign(href);
  }

  return <a className={className} href={href} onClick={startFlow}>{label}</a>;
}
