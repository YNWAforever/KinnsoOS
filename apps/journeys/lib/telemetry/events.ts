import {analyticsConsentMaxAge, journeyConsentVersion} from '../journey-flow/consent.ts';

export const analyticsConsentSessionKey = 'kinnso.analytics.journey.v1';
export const analyticsConsentVersionKey = 'kinnso.analytics.consent-version.v1';
export const analyticsConsentDecisionKey = 'kinnso.analytics.consent.v1';

export const eventNames = ['guide_viewed','bookmark_saved','trip_created','trip_imported','return_visit','record_saved','guide_published','verified_outcome'] as const;
export type EventName = typeof eventNames[number];
export type TelemetryEvent = {name:EventName;mode:'connected';context:'traveller'|'creator';consent:'accepted';requestId:string;anonymousSessionId?:string;actorPseudonym?:string};
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Reject unknown properties instead of silently transporting personal payloads. */
export function parseEvent(value:unknown):TelemetryEvent|null {
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const v=value as Record<string,unknown>;
 if(Object.keys(v).some(k=>!['name','mode','context','consent','requestId','anonymousSessionId','actorPseudonym'].includes(k))||
 !eventNames.includes(v.name as EventName)||v.mode!=='connected'||!['traveller','creator'].includes(String(v.context))||v.consent!=='accepted'||
 typeof v.requestId!=='string'||!uuid.test(v.requestId)||
 (v.anonymousSessionId!==undefined&&(typeof v.anonymousSessionId!=='string'||!uuid.test(v.anonymousSessionId)))||
 (v.actorPseudonym!==undefined&&(typeof v.actorPseudonym!=='string'||! /^[0-9a-f]{64}$/.test(v.actorPseudonym))))return null;
 return {...v} as TelemetryEvent;
}

/** Existing aggregate clients may continue to use an unexpired v1 grant. */
export function readConsent(storage: Pick<Storage, 'getItem'> | null, now = Date.now()): AggregateConsent {
  try {
    const id = storage?.getItem(analyticsConsentSessionKey);
    const grant = storage?.getItem(analyticsConsentVersionKey);
    const [version, expiry] = grant?.split(':') ?? [];
    if (storage?.getItem(analyticsConsentDecisionKey) === 'accepted' && id && uuid.test(id) &&
        ((version === 'v1' && expiry && Number.isFinite(Number(expiry)) && Number(expiry) > now) ||
         activeJourneyGrant(grant, now))) return {consent:'accepted', anonymousSessionId:id};
  } catch { /* Storage denial means no tracking. */ }
  return {consent:'denied'};
}

type AggregateConsent = {consent: 'accepted'; anonymousSessionId: string} | {consent: 'denied'};

function activeJourneyGrant(grant: string | null | undefined, now: number): boolean {
  const [version, expiry, ...extra] = grant?.split(':') ?? [];
  if (version !== journeyConsentVersion || !expiry || !/^\d+$/.test(expiry) || extra.length) return false;
  const expires = Number(expiry);
  return expires > now && expires <= now + analyticsConsentMaxAge * 1000;
}

export function readJourneyConsent(storage: Pick<Storage, 'getItem'> | null, now = Date.now()): boolean {
  try {
    return storage?.getItem(analyticsConsentDecisionKey) === 'accepted' &&
      activeJourneyGrant(storage.getItem(analyticsConsentVersionKey), now);
  } catch { return false; }
}
