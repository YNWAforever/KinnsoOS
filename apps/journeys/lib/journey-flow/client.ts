import {sources, type Source} from '../discovery-metrics/contracts';
import {analyticsConsentVersionKey, readJourneyConsent, uuid} from '../telemetry/events';
import {publicAccountLanguage} from '../seo/public-language';
import {analyticsConsentMaxAge, clearJourneyTracking, journeyConsentWithdrawalKey, journeyTrackingKeys} from './consent';
import {readTripIntentContext, sameTripIntentSelection, type JourneyStage, type TripIntentContext} from './contracts';

type JourneyFlow = {
  id: string;
  context: TripIntentContext;
  source: Source;
  createdAt: string;
  expiresAt: number;
  plannerOpened?: true;
  creationRequestId?: string;
};

const [flowKey, tripsKey] = journeyTrackingKeys;

export function hasJourneyConsent(): boolean {
  try {
    if (navigator.locks && localStorage.getItem(journeyConsentWithdrawalKey) === null && readJourneyConsent(localStorage)) return true;
    clearJourneyTracking(localStorage);
  } catch { /* Storage is optional. */ }
  return false;
}

function postStage(flow: JourneyFlow, stage: JourneyStage, subject?: {subjectId:string} | {guideId:string}) {
  void fetch('/api/journey-flow', {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
    referrerPolicy: 'no-referrer', keepalive: true, headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({flowId: flow.id, stage, context: flow.context, source: flow.source, ...subject}),
  }).catch(() => {});
}

export async function startJourneyFlow(context: TripIntentContext, source: Source) {
  try {
    // Let public navigation proceed if a consent change already owns the lock.
    await navigator.locks.request(journeyConsentWithdrawalKey, {ifAvailable: true}, lock => {
      if (!lock || !hasJourneyConsent()) return;
      const expiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
      const now = Date.now();
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return;
      const flow = {id: crypto.randomUUID(), context, source, createdAt: new Date(now).toISOString(), expiresAt};
      localStorage.setItem(flowKey, JSON.stringify(flow));
      postStage(flow, 'plan_started');
    });
  } catch { /* Measurement is optional. */ }
}

function readActiveFlow(): JourneyFlow | null {
  const flow: Partial<JourneyFlow> | null = JSON.parse(localStorage.getItem(flowKey) ?? 'null');
  const valid = validFlow(flow);
  if (flow && !valid) localStorage.removeItem(flowKey);
  return valid;
}

function validFlow(flow?: Partial<JourneyFlow> | null): JourneyFlow | null {
  if (!flow) return null;
  const now = Date.now();
  const expiresAt = flow.expiresAt;
  const createdAt = typeof flow.createdAt === 'string' ? Date.parse(flow.createdAt) : NaN;
  const grantExpiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= now ||
      expiresAt !== grantExpiresAt || !Number.isFinite(createdAt) || createdAt > now ||
      expiresAt > createdAt + analyticsConsentMaxAge * 1000) {
    return null;
  }
  const context = readTripIntentContext(flow.context);
  if (!context || typeof flow.id !== 'string' || !uuid.test(flow.id) || !flow.source || !sources.includes(flow.source)) return null;
  return {id: flow.id, context, source: flow.source, createdAt: new Date(createdAt).toISOString(), expiresAt,
    ...(typeof flow.creationRequestId === 'string' && uuid.test(flow.creationRequestId) ? {creationRequestId:flow.creationRequestId} : {}),
    ...(flow.plannerOpened === true ? {plannerOpened: true} : {})};
}

export function flowIdForWithdrawal(): string | undefined {
  try { return hasJourneyConsent() ? readActiveFlow()?.id : undefined; }
  catch { return undefined; }
}

async function withSelectedFlow(context: TripIntentContext, action: (flow: JourneyFlow) => void) {
  if (!hasJourneyConsent()) return;
  try {
    await navigator.locks.request(journeyConsentWithdrawalKey, () => {
      if (!hasJourneyConsent()) return;
      const flow = readActiveFlow();
      // The approved UUID can change or become unavailable between discovery and Studio.
      if (!flow || publicAccountLanguage(flow.context.locale) !== context.locale ||
          !sameTripIntentSelection(flow.context, context)) return;
      action(flow);
    });
  } catch { /* Studio keeps working without consent storage or a writer. */ }
}

export function recordPlannerOpened(context: TripIntentContext) {
  return withSelectedFlow(context, flow => {
    if (flow.plannerOpened) return;
    const opened: JourneyFlow = {...flow, plannerOpened: true, context: {...context, locale: flow.context.locale}};
    localStorage.setItem(flowKey, JSON.stringify(opened));
    postStage(opened, 'planner_opened');
  });
}

export function discardJourneySelection(context: TripIntentContext) {
  return withSelectedFlow(context, () => localStorage.removeItem(flowKey));
}

// Keep previous trips independent of the most recent Plan click. All entries
// expire with the original grant, including aggregate-only return day markers.
type TripBindings = {
  expiresAt: number;
  trips: Record<string, JourneyFlow>;
  guides: Record<string, string>;
  returns: Record<string, string>;
};

function bindings(): TripBindings {
  const expiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
  const saved: TripBindings | null = JSON.parse(localStorage.getItem(tripsKey) ?? 'null');
  if (saved?.expiresAt === expiresAt && saved.trips && saved.guides && saved.returns) return saved;
  if (saved) localStorage.removeItem(tripsKey);
  return {expiresAt, trips:{}, guides:{}, returns:{}};
}

function saveBindings(value: TripBindings) {
  if (hasJourneyConsent() && value.expiresAt === Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1])) {
    localStorage.setItem(tripsKey, JSON.stringify(value));
  }
}

function selectedFlow(id: string, saved: TripBindings) {
  const active = readActiveFlow();
  const flow = active?.id === id ? active : validFlow(Object.values(saved.trips).find(item => item.id === id));
  return flow?.plannerOpened ? flow : null;
}

// A recovered command may only reuse the flow captured on its first attempt.
export function creationJourney(requestId: string, retry: boolean): string | null {
  try {
    if (!hasJourneyConsent() || !uuid.test(requestId)) return null;
    const flow = readActiveFlow();
    if (!flow?.plannerOpened) return null;
    if (retry || flow.creationRequestId) return flow.creationRequestId === requestId ? flow.id : null;
    if (Object.values(bindings().trips).some(item => item.id === flow.id)) return null;
    localStorage.setItem(flowKey, JSON.stringify({...flow, creationRequestId:requestId}));
    return flow.id;
  } catch { return null; }
}

export function releaseRejectedJourney(requestId: string): void {
  try {
    if (!hasJourneyConsent()) return;
    const flow = readActiveFlow();
    if (flow && flow.creationRequestId === requestId) {
      delete flow.creationRequestId;
      localStorage.setItem(flowKey, JSON.stringify(flow));
    }
  } catch { /* The corrected command can proceed without attribution. */ }
}

export function bindTripFlow(tripId: string, flowId: string): void {
  try {
    if (!hasJourneyConsent() || !uuid.test(tripId) || !uuid.test(flowId)) return;
    const saved = bindings();
    const flow = selectedFlow(flowId, saved);
    if (!flow || saved.trips[tripId]) return;
    saved.trips[tripId] = flow;
    saveBindings(saved);
  } catch { /* A failed binding cannot change the save receipt. */ }
}

export function readTripFlow(tripId: string): string | null {
  try {
    if (!hasJourneyConsent() || !uuid.test(tripId)) return null;
    const flow = validFlow(bindings().trips[tripId]);
    return flow?.plannerOpened ? flow.id : null;
  } catch { return null; }
}

export function journeyFlowHeaders(flowId?: string): Record<string,string> {
  try {
    if (!hasJourneyConsent() || !flowId || !uuid.test(flowId)) return {};
    const flow = selectedFlow(flowId, bindings());
    if (flow) return {
      'X-Kinnso-Journey-Flow':flow.id,
      'X-Kinnso-Journey-Context':JSON.stringify({...flow.context, destinationId:null}),
    };
  } catch { /* Send the product request without optional headers. */ }
  return {};
}

export function recordDeviceTripSaved(context: TripIntentContext, tripId: string) {
  return withSelectedFlow(context, flow => {
    if (!flow.plannerOpened || !uuid.test(tripId)) return;
    bindTripFlow(tripId, flow.id);
    postStage(flow, 'device_trip_saved', {subjectId:tripId});
  });
}

// Called by the matching guide link, never by a generic guide page view.
export function recordMatchedGuideOpened(tripId: string, guideId: string) {
  try {
    if (!hasJourneyConsent() || !uuid.test(tripId) || !uuid.test(guideId)) return;
    const saved = bindings();
    const flow = validFlow(saved.trips[tripId]);
    if (!flow?.plannerOpened) return;
    saved.guides[guideId] = tripId;
    saveBindings(saved);
    postStage(flow, 'matched_guide_opened', {guideId});
  } catch { /* Never interfere with navigation. */ }
}

export function guideJourneyHeaders(guideId: string, requestId?: string): Record<string,string> {
  try {
    if (hasJourneyConsent() && uuid.test(guideId)) {
      const saved = bindings();
      let tripId = saved.guides[guideId];
      if (requestId && uuid.test(requestId)) {
        // A retried command must not follow a more recent click from another trip.
        const key = guideId + ':' + requestId;
        if (!(key in saved.guides) && tripId) {
          saved.guides[key] = tripId;
          saveBindings(saved);
        }
        tripId = saved.guides[key];
      }
      if (tripId) return journeyFlowHeaders(readTripFlow(tripId) ?? undefined);
    }
  } catch { /* No attributable guide selection. */ }
  return {};
}

export async function recordTripReturn(tripId: string, actorId: string, createdAt?: string) {
  try {
    if (!hasJourneyConsent() || !uuid.test(tripId) || !uuid.test(actorId) ||
        !createdAt || !(Date.parse(createdAt) <= Date.now() - 86400000)) return;
    await navigator.locks.request(journeyConsentWithdrawalKey, () => {
      if (!hasJourneyConsent()) return;
      const saved = bindings();
      const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10);
      if (saved.returns[tripId] === day) return;
      saved.returns[tripId] = day;
      saveBindings(saved);
      const headers = journeyFlowHeaders(readTripFlow(tripId) ?? undefined);
      void fetch('/api/return-visit', {
        method:'POST', mode:'same-origin', redirect:'error', credentials:'same-origin', referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json','X-Kinnso-Intent-Actor':actorId,...headers},
        body:JSON.stringify({tripId}),
      }).catch(() => {});
    });
  } catch { /* Return observation is best effort, including its daily claim. */ }
}
