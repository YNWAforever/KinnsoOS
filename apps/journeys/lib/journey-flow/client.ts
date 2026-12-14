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

const [flowKey, tripsKey, returnsKey] = journeyTrackingKeys;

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

type GuideRequestAttribution =
  | {state: 'sign-in'; selection: string}
  | {state: 'submitted'; selection: string | null};

// Keep previous trips independent of the most recent Plan click. All entries
// expire with the original grant.
type TripBindings = {
  expiresAt: number;
  trips: Record<string, JourneyFlow>;
  openedGuides: Record<string, true>;
  guideSelections: Record<string, {guideId: string; tripId: string}>;
  guideRequests: Record<string, GuideRequestAttribution>;
};

function bindings(): TripBindings {
  const expiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
  const saved: TripBindings | null = JSON.parse(localStorage.getItem(tripsKey) ?? 'null');
  if (saved?.expiresAt === expiresAt && saved.trips) return {
    expiresAt, trips: saved.trips, openedGuides: saved.openedGuides ?? {},
    guideSelections: saved.guideSelections ?? {}, guideRequests: saved.guideRequests ?? {},
  };
  if (saved) localStorage.removeItem(tripsKey);
  return {expiresAt, trips:{}, openedGuides:{}, guideSelections:{}, guideRequests:{}};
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

// Only the approved shelf navigation receives a fragment. Its random reference
// contains neither the trip ID nor the flow ID and is resolved under the current grant.
const guideJourneyPrefix = '#guide-match-';

function guideSelection(saved: TripBindings, guideId: string, fragment: string) {
  const key = fragment.startsWith(guideJourneyPrefix) ? fragment.slice(guideJourneyPrefix.length) : '';
  const selection = uuid.test(key) ? saved.guideSelections[key] : undefined;
  return selection?.guideId === guideId ? validFlow(saved.trips[selection.tripId]) : null;
}

export function recordMatchedGuideOpened(tripId: string, guideId: string): string {
  try {
    if (!hasJourneyConsent() || !uuid.test(tripId) || !uuid.test(guideId)) return '';
    const saved = bindings();
    const flow = validFlow(saved.trips[tripId]);
    if (!flow?.plannerOpened) return '';
    const selectionId = crypto.randomUUID();
    saved.guideSelections[selectionId] = {guideId, tripId};
    const key = flow.id + ':' + guideId;
    const alreadyOpened = saved.openedGuides[key];
    saved.openedGuides[key] = true;
    saveBindings(saved);
    if (!alreadyOpened) postStage(flow, 'matched_guide_opened', {guideId});
    return guideJourneyPrefix + selectionId;
  } catch { return ''; }
}

export function currentGuideJourney(guideId: string): string {
  try {
    const fragment = window.location.hash;
    return fragment.startsWith(guideJourneyPrefix) && hasJourneyConsent() &&
      guideSelection(bindings(), guideId, fragment)?.plannerOpened ? fragment : '';
  } catch { return ''; }
}

// The sign-in hop carries the original guide entry. Only a submission can
// turn that selection into an attribution decision for subsequent retries.
export function prepareGuideBookmarkSignIn(guideId: string, requestId: string, selection: string) {
  try {
    if (!selection || !hasJourneyConsent() || !uuid.test(guideId) || !uuid.test(requestId)) return;
    const saved = bindings();
    const key = guideId + ':' + requestId;
    if (key in saved.guideRequests || !guideSelection(saved, guideId, selection)?.plannerOpened) return;
    saved.guideRequests[key] = {state: 'sign-in', selection};
    saveBindings(saved);
  } catch { /* Sign-in can proceed without optional attribution. */ }
}

// A failed account check pins the first submitted attempt as unmeasured.
export function rememberUnlinkedGuideRequest(guideId: string, requestId: string) {
  try {
    if (!hasJourneyConsent() || !uuid.test(guideId) || !uuid.test(requestId)) return;
    const saved = bindings();
    const key = guideId + ':' + requestId;
    if (saved.guideRequests[key]?.state === 'submitted') return;
    saved.guideRequests[key] = {state: 'submitted', selection: null};
    saveBindings(saved);
  } catch { /* A storage failure must not prevent the bookmark. */ }
}

export function guideJourneyHeaders(
  guideId: string, requestId?: string, retry = false, selection = currentGuideJourney(guideId),
): Record<string,string> {
  try {
    if (!hasJourneyConsent() || !uuid.test(guideId)) return {};
    const saved = bindings();
    let fragment: string | null = selection;
    if (requestId && uuid.test(requestId)) {
      const key = guideId + ':' + requestId;
      const previous = saved.guideRequests[key];
      if (previous?.state === 'submitted') {
        fragment = previous.selection;
      } else {
        // Older bindings did not distinguish a sign-in hop from a submission.
        const matchesSignIn = previous?.state === 'sign-in' && previous.selection === selection;
        fragment = (!retry || matchesSignIn) && guideSelection(saved, guideId, selection)?.plannerOpened ? selection : null;
        saved.guideRequests[key] = {state: 'submitted', selection: fragment};
        saveBindings(saved);
      }
    }
    const flow = fragment ? guideSelection(saved, guideId, fragment) : null;
    return flow?.plannerOpened ? journeyFlowHeaders(flow.id) : {};
  } catch { return {}; }
}

export async function recordTripReturn(tripId: string, actorId: string, createdAt?: string) {
  try {
    if (!hasJourneyConsent() || !uuid.test(tripId) || !uuid.test(actorId) ||
        !createdAt || !(Date.parse(createdAt) <= Date.now() - 86400000)) return;
    await navigator.locks.request(journeyConsentWithdrawalKey, () => {
      if (!hasJourneyConsent()) return;
      // Only this locked path writes daily claims. A stale trip or guide write
      // from another tab can never overwrite them.
      const expiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
      const claims: {expiresAt:number; days:Record<string,string>} | null = JSON.parse(localStorage.getItem(returnsKey) ?? 'null');
      const days = claims?.expiresAt === expiresAt ? claims.days : {};
      const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10);
      if (days[tripId] === day) return;
      days[tripId] = day;
      localStorage.setItem(returnsKey, JSON.stringify({expiresAt, days}));
      const headers = journeyFlowHeaders(readTripFlow(tripId) ?? undefined);
      void fetch('/api/return-visit', {
        method:'POST', mode:'same-origin', redirect:'error', credentials:'same-origin', referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json','X-Kinnso-Intent-Actor':actorId,...headers},
        body:JSON.stringify({tripId}),
      }).catch(() => {});
    });
  } catch { /* Return observation is best effort, including its daily claim. */ }
}
