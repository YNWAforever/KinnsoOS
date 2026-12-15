import {sources, type Source} from '../discovery-metrics/contracts';
import {analyticsConsentVersionKey, readJourneyConsent, uuid} from '../telemetry/events';
import {publicAccountLanguage} from '../seo/public-language';
import {
  accountGenerationKey, accountInvalidationChannel, accountInvalidationEvent, analyticsConsentMaxAge,
  clearJourneyTracking, journeyConsentVersion, journeyConsentWithdrawalKey, journeyFenceFailureSignal, journeyTrackingKeys,
} from './consent';
import {readTripIntentContext, sameTripIntentSelection, type JourneyStage, type TripIntentContext} from './contracts';

type JourneyFlow = {
  id: string;
  context: TripIntentContext;
  source: Source;
  createdAt: string;
  expiresAt: number;
  plannerOpened?: true;
  generation?: string;
};

const [flowKey, tripsKey, returnsKey] = journeyTrackingKeys;

export const journeyFenceDeniedKey = 'kinnso.trip-intent.fence-denied.v1';
const generation = () => localStorage.getItem(accountGenerationKey) ?? undefined;
let fenceDisabled = false;
let disabledGrant: string | null | undefined;
let disabledAt = 0;
let lifecycleChannel: BroadcastChannel | undefined;

function journeyGrantExpiry(grant: string | null | undefined): number | null {
  const [version, expiry, ...extra] = (grant ?? '').split(':');
  if (version !== journeyConsentVersion || extra.length || !expiry || !/^\d+$/.test(expiry)) return null;
  return Number(expiry);
}

function journeyDenialAllows(storage: Storage): boolean {
  let marker: string | null;
  try { marker = storage.getItem(journeyFenceDeniedKey); }
  catch { return false; }
  if (marker === null) return true;
  const deniedExpiry = /^\d+$/.test(marker) ? Number(marker) : Number.MAX_SAFE_INTEGER;
  let current: string | null;
  try { current = storage.getItem(analyticsConsentVersionKey); }
  catch { return false; }
  const expiry = journeyGrantExpiry(current);
  if (expiry === null || expiry <= deniedExpiry || !readJourneyConsent(storage)) return false;
  try { storage.removeItem(journeyFenceDeniedKey); } catch { /* The newer grant remains valid. */ }
  return true;
}

export function disableJourneyMeasurementForGrant(): void {
  if (fenceDisabled) return;
  fenceDisabled = true;
  let grant: string | null | undefined;
  let confirmed = false;
  try {
    grant = localStorage.getItem(analyticsConsentVersionKey);
    confirmed = typeof grant === 'string' && journeyGrantExpiry(grant) !== null && readJourneyConsent(localStorage);
  } catch { grant = undefined; }
  disabledGrant = grant;
  disabledAt = Date.now();
  if (!confirmed) return;
  try { clearJourneyTracking(localStorage); } catch { /* The marker and in-memory fence still block this grant. */ }
  const expiry = journeyGrantExpiry(grant);
  if (expiry !== null) {
    try { localStorage.setItem(journeyFenceDeniedKey, String(expiry)); }
    catch { /* In-memory and broadcast fences remain best effort. */ }
  }
}

function journeyFenceAllows(storage: Storage): boolean {
  if (!journeyDenialAllows(storage)) return false;
  if (!fenceDisabled) return true;
  let current: string | null;
  try { current = storage.getItem(analyticsConsentVersionKey); }
  catch { return false; }
  if (disabledGrant !== undefined) {
    if (current === disabledGrant) return false;
    fenceDisabled = false;
    disabledGrant = undefined;
    disabledAt = 0;
    return true;
  }
  if (current === null) return false;
  const expiry = journeyGrantExpiry(current);
  if (expiry === null || expiry <= disabledAt + analyticsConsentMaxAge * 1000) return false;
  fenceDisabled = false;
  disabledGrant = undefined;
  disabledAt = 0;
  return true;
}

function parseFenceFailureSignal(value: string | null): {grant?: string; at?: string} | null {
  if (!value || !value.startsWith(journeyFenceFailureSignal + ':')) return null;
  const tag = value.slice(journeyFenceFailureSignal.length + 1);
  if (/^\d+$/.test(tag)) return {grant:tag};
  if (tag.startsWith('at:') && /^\d+$/.test(tag.slice(3))) return {at:tag.slice(3)};
  return null;
}

function signalTargetsCurrentGrant(grantTag: unknown, timeTag: unknown): boolean {
  let current: string | null;
  try { current = localStorage.getItem(analyticsConsentVersionKey); }
  catch { return false; }
  const expiry = journeyGrantExpiry(current);
  if (expiry === null || !readJourneyConsent(localStorage)) return false;
  if (typeof grantTag === 'string' && /^\d+$/.test(grantTag)) return expiry <= Number(grantTag);
  if (typeof timeTag === 'string' && /^\d+$/.test(timeTag)) return expiry <= Number(timeTag) + analyticsConsentMaxAge * 1000;
  return false;
}

function handleFenceFailureSignal(grantTag: unknown, timeTag: unknown): void {
  if (signalTargetsCurrentGrant(grantTag, timeTag)) disableJourneyMeasurementForGrant();
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener(accountInvalidationEvent, event => {
    const detail = (event as CustomEvent<{journeyFenceFailed?: unknown; journeyFenceGrant?: unknown; journeyFenceAt?: unknown}>).detail;
    if (detail?.journeyFenceFailed === true) handleFenceFailureSignal(detail.journeyFenceGrant, detail.journeyFenceAt);
  });
  window.addEventListener('storage', event => {
    if (event.key !== accountInvalidationChannel && event.key !== accountInvalidationChannel + ':journey') return;
    const signal = parseFenceFailureSignal(event.newValue);
    if (signal) handleFenceFailureSignal(signal.grant, signal.at);
  });
  const Channel = (window as typeof window & {BroadcastChannel?: typeof BroadcastChannel}).BroadcastChannel;
  if (typeof Channel === 'function') {
    try {
      lifecycleChannel = new Channel(accountInvalidationChannel);
      lifecycleChannel.onmessage = event => {
        if (event.data?.journeyFenceFailed === true) handleFenceFailureSignal(event.data.journeyFenceGrant, event.data.journeyFenceAt);
      };
      (lifecycleChannel as BroadcastChannel & {unref?: () => void}).unref?.();
    } catch { /* Account broadcast is optional. */ }
  }
  window.addEventListener('pagehide', () => {
    lifecycleChannel?.close();
    lifecycleChannel = undefined;
  }, {once: true});
}

// Fence synchronous navigation hooks as well as locked mutations. A tab may
// invalidate the account between any two localStorage operations.
function persist(key: string, value: {generation?: string; expiresAt: number}) {
  const current = () => hasJourneyConsent() && generation() === value.generation &&
    value.expiresAt === Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
  if (!current()) return false;
  const encoded = JSON.stringify(value);
  localStorage.setItem(key, encoded);
  if (current()) return true;
  try { if (localStorage.getItem(key) === encoded) localStorage.removeItem(key); } catch { /* The grant fence already rejected this write. */ }
  return false;
}

export function hasJourneyConsent(enabled = true): boolean {
  if (!enabled) return false;
  try {
    if (!journeyFenceAllows(localStorage)) { clearJourneyTracking(localStorage); return false; }
    if (navigator.locks && localStorage.getItem(journeyConsentWithdrawalKey) === null && readJourneyConsent(localStorage)) return true;
    clearJourneyTracking(localStorage);
  } catch { /* Storage is optional. */ }
  return false;
}

function postStage(flow: JourneyFlow, stage: JourneyStage | 'shelf_observed', subject?: {subjectId:string;outcome?:'empty'|'ready'} | {guideId:string}) {
  void fetch('/api/journey-flow', {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
    referrerPolicy: 'no-referrer', keepalive: true, headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({flowId: flow.id, stage, context: flow.context, source: stage === 'plan_started' ? flow.source : 'unknown', ...subject}),
  }).catch(() => {});
}

export async function startJourneyFlow(context: TripIntentContext, referral: Source | (() => Source), enabled = true) {
  if (!enabled) return;
  try {
    // Let public navigation proceed if a consent change already owns the lock.
    await navigator.locks.request(journeyConsentWithdrawalKey, {ifAvailable: true}, lock => {
      if (!lock || !hasJourneyConsent()) return;
      const expiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
      const now = Date.now();
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return;
      const source = typeof referral === 'function' ? referral() : referral;
      const flow = {id: crypto.randomUUID(), context, source, generation:generation(), createdAt: new Date(now).toISOString(), expiresAt};
      if (!persist(flowKey, flow)) return;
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
  if (!flow || flow.generation !== generation()) return null;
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
    generation:flow.generation,
    ...(flow.plannerOpened === true ? {plannerOpened: true} : {})};
}

export function flowIdForWithdrawal(): string | undefined {
  try {
    if (localStorage.getItem(journeyConsentWithdrawalKey) !== null || !journeyFenceAllows(localStorage) ||
        !readJourneyConsent(localStorage)) return undefined;
    return readActiveFlow()?.id;
  }
  catch { return undefined; }
}

async function withSelectedFlow(context: TripIntentContext, action: (flow: JourneyFlow) => void, enabled = true) {
  if (!enabled || !hasJourneyConsent()) return;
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

export function recordPlannerOpened(context: TripIntentContext, enabled = true) {
  return withSelectedFlow(context, flow => {
    if (flow.plannerOpened) return;
    const opened: JourneyFlow = {...flow, plannerOpened: true, context: {...context, locale: flow.context.locale}};
    if (!persist(flowKey, opened)) return;
    postStage(opened, 'planner_opened');
  }, enabled);
}

export function discardJourneySelection(context: TripIntentContext, enabled = true) {
  return withSelectedFlow(context, () => localStorage.removeItem(flowKey), enabled);
}

type GuideRequestAttribution =
  | {state: 'sign-in'; selection: string}
  | {state: 'submitted'; selection: string | null};

// Keep previous trips independent of the most recent Plan click. All entries
// expire with the original grant.
type TripBindings = {
  generation?: string;
  expiresAt: number;
  trips: Record<string, JourneyFlow>;
  observedShelves?: Record<string,true>;
  openedGuides: Record<string, true>;
  guideSelections: Record<string, {guideId: string; tripId: string}>;
  guideRequests: Record<string, GuideRequestAttribution>;
};

function bindings(): TripBindings {
  const expiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
  const epoch = generation();
  const saved: TripBindings | null = JSON.parse(localStorage.getItem(tripsKey) ?? 'null');
  if (saved?.expiresAt === expiresAt && saved.generation === epoch && saved.trips) return {
    generation:epoch, expiresAt, trips: saved.trips, observedShelves:saved.observedShelves, openedGuides: saved.openedGuides ?? {},
    guideSelections: saved.guideSelections ?? {}, guideRequests: saved.guideRequests ?? {},
  };
  if (saved) localStorage.removeItem(tripsKey);
  return {generation:epoch, expiresAt, trips:{}, openedGuides:{}, guideSelections:{}, guideRequests:{}};
}

function saveBindings(value: TripBindings) {
  return persist(tripsKey, value);
}

function selectedFlow(id: string, saved: TripBindings) {
  const active = readActiveFlow();
  const flow = active?.id === id ? active : validFlow(Object.values(saved.trips).find(item => item.id === id));
  return flow?.plannerOpened ? flow : null;
}

export function bindTripFlow(tripId: string, flowId: string, enabled = true) {
  try {
    if (!enabled || !hasJourneyConsent() || !uuid.test(tripId) || !uuid.test(flowId)) return;
    const saved = bindings();
    const flow = selectedFlow(flowId, saved);
    if (!flow) return false;
    if (saved.trips[tripId]) return saved.trips[tripId].id === flow.id;
    saved.trips[tripId] = flow;
    return saveBindings(saved);
  } catch { /* A failed binding cannot change the save receipt. */ }
}

export function readTripFlow(tripId: string, enabled = true): string | null {
  try {
    if (!enabled || !hasJourneyConsent() || !uuid.test(tripId)) return null;
    const flow = validFlow(bindings().trips[tripId]);
    return flow?.plannerOpened ? flow.id : null;
  } catch { return null; }
}

export function journeyFlowHeaders(flowId?: string, enabled = true): Record<string,string> {
  try {
    if (!enabled || !hasJourneyConsent() || !flowId || !uuid.test(flowId)) return {};
    const flow = selectedFlow(flowId, bindings());
    if (flow) return {
      'X-Kinnso-Journey-Flow':flow.id,
      'X-Kinnso-Journey-Context':JSON.stringify({...flow.context, destinationId:null}),
    };
  } catch { /* Send the product request without optional headers. */ }
  return {};
}

export function recordDeviceTripSaved(context: TripIntentContext, tripId: string, enabled = true) {
  return withSelectedFlow(context, flow => {
    if (!flow.plannerOpened || !uuid.test(tripId)) return;
    if (!bindTripFlow(tripId, flow.id)) return;
    postStage(flow, 'device_trip_saved', {subjectId:tripId});
  }, enabled);
}

// One definitive, successfully rendered outcome per saved trip, even on reload.
// Partial/unavailable reads are not evidence of an empty destination.
export function recordShelf(tripId: string, status: string, enabled = true) {
  try {
    if (!enabled || (status !== 'empty' && status !== 'ready') || !uuid.test(tripId) || !hasJourneyConsent()) return;
    const saved = bindings();
    const flow = validFlow(saved.trips[tripId]);
    if (!flow?.plannerOpened || saved.observedShelves?.[tripId]) return;
    saved.observedShelves = {...saved.observedShelves,[tripId]:true};
    if (saveBindings(saved)) postStage(flow, 'shelf_observed', {subjectId:tripId,outcome:status});
  } catch { /* A shelf remains usable without measurement. */ }
}

// Only the approved shelf navigation receives a fragment. Its random reference
// contains neither the trip ID nor the flow ID and is resolved under the current grant.
const guideJourneyPrefix = '#guide-match-';

function guideSelection(saved: TripBindings, guideId: string, fragment: string) {
  const key = fragment.startsWith(guideJourneyPrefix) ? fragment.slice(guideJourneyPrefix.length) : '';
  const selection = uuid.test(key) ? saved.guideSelections[key] : undefined;
  return selection?.guideId === guideId ? validFlow(saved.trips[selection.tripId]) : null;
}

export function recordMatchedGuideOpened(tripId: string, guideId: string, enabled = true): string {
  try {
    if (!enabled || !hasJourneyConsent() || !uuid.test(tripId) || !uuid.test(guideId)) return '';
    const saved = bindings();
    const flow = validFlow(saved.trips[tripId]);
    if (!flow?.plannerOpened) return '';
    const selectionId = crypto.randomUUID();
    saved.guideSelections[selectionId] = {guideId, tripId};
    const key = flow.id + ':' + guideId;
    const alreadyOpened = saved.openedGuides[key];
    saved.openedGuides[key] = true;
    if (!saveBindings(saved)) return '';
    if (!alreadyOpened) postStage(flow, 'matched_guide_opened', {guideId});
    return guideJourneyPrefix + selectionId;
  } catch { return ''; }
}

export function currentGuideJourney(guideId: string, enabled = true): string {
  try {
    if (!enabled) return '';
    const fragment = window.location.hash;
    return fragment.startsWith(guideJourneyPrefix) && hasJourneyConsent() &&
      guideSelection(bindings(), guideId, fragment)?.plannerOpened ? fragment : '';
  } catch { return ''; }
}

// The sign-in hop carries the original guide entry. Only a submission can
// turn that selection into an attribution decision for subsequent retries.
export function prepareGuideBookmarkSignIn(guideId: string, requestId: string, selection: string, enabled = true) {
  try {
    if (!enabled || !selection || !hasJourneyConsent() || !uuid.test(guideId) || !uuid.test(requestId)) return;
    const saved = bindings();
    const key = guideId + ':' + requestId;
    if (key in saved.guideRequests || !guideSelection(saved, guideId, selection)?.plannerOpened) return;
    saved.guideRequests[key] = {state: 'sign-in', selection};
    saveBindings(saved);
  } catch { /* Sign-in can proceed without optional attribution. */ }
}

// A failed account check pins the first submitted attempt as unmeasured.
export function rememberUnlinkedGuideRequest(guideId: string, requestId: string, enabled = true) {
  try {
    if (!enabled || !hasJourneyConsent() || !uuid.test(guideId) || !uuid.test(requestId)) return;
    const saved = bindings();
    const key = guideId + ':' + requestId;
    if (saved.guideRequests[key]?.state === 'submitted') return;
    saved.guideRequests[key] = {state: 'submitted', selection: null};
    saveBindings(saved);
  } catch { /* A storage failure must not prevent the bookmark. */ }
}

export function guideJourneyHeaders(
  guideId: string, requestId?: string, retry = false, selection?: string, enabled = true,
): Record<string,string> {
  try {
    if (!enabled || !hasJourneyConsent() || !uuid.test(guideId)) return {};
    const saved = bindings();
    const selected = selection ?? currentGuideJourney(guideId, enabled);
    let fragment: string | null = selected;
    if (requestId && uuid.test(requestId)) {
      const key = guideId + ':' + requestId;
      const previous = saved.guideRequests[key];
      if (previous?.state === 'submitted') {
        fragment = previous.selection;
      } else {
        // Older bindings did not distinguish a sign-in hop from a submission.
        const matchesSignIn = previous?.state === 'sign-in' && previous.selection === selected;
        fragment = (!retry || matchesSignIn) && guideSelection(saved, guideId, selected)?.plannerOpened ? selected : null;
        saved.guideRequests[key] = {state: 'submitted', selection: fragment};
        saveBindings(saved);
      }
    }
    const flow = fragment ? guideSelection(saved, guideId, fragment) : null;
    return flow?.plannerOpened ? journeyFlowHeaders(flow.id) : {};
  } catch { return {}; }
}

export async function recordTripReturn(tripId: string, actorId: string, createdAt?: string, enabled = true) {
  try {
    if (!enabled || !hasJourneyConsent() || !uuid.test(tripId) || !uuid.test(actorId) ||
        !createdAt || !(Date.parse(createdAt) <= Date.now() - 86400000)) return;
    await navigator.locks.request(journeyConsentWithdrawalKey, () => {
      if (!hasJourneyConsent()) return;
      // Only this locked path writes daily claims. A stale trip or guide write
      // from another tab can never overwrite them.
      const expiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
      const epoch = generation();
      const claims: {generation?:string; expiresAt:number; days:Record<string,string>} | null = JSON.parse(localStorage.getItem(returnsKey) ?? 'null');
      const days = claims?.expiresAt === expiresAt && claims.generation === epoch ? claims.days : {};
      const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0,10);
      if (days[tripId] === day) return;
      days[tripId] = day;
      const claim = {generation:epoch, expiresAt, days};
      if (!persist(returnsKey, claim)) return;
      const headers = journeyFlowHeaders(readTripFlow(tripId) ?? undefined);
      void fetch('/api/return-visit', {
        method:'POST', mode:'same-origin', redirect:'error', credentials:'same-origin', referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json','X-Kinnso-Intent-Actor':actorId,...headers},
        body:JSON.stringify({tripId}),
      }).catch(() => {});
    });
  } catch { /* Return observation is best effort, including its daily claim. */ }
}
