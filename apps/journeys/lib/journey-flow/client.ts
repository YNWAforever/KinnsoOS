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
};

const [flowKey] = journeyTrackingKeys;

export function hasJourneyConsent(): boolean {
  try {
    if (navigator.locks && localStorage.getItem(journeyConsentWithdrawalKey) === null && readJourneyConsent(localStorage)) return true;
    clearJourneyTracking(localStorage);
  } catch { /* Storage is optional. */ }
  return false;
}

function postStage(flow: JourneyFlow, stage: JourneyStage) {
  void fetch('/api/journey-flow', {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error',
    referrerPolicy: 'no-referrer', keepalive: true, headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({flowId: flow.id, stage, context: flow.context, source: flow.source}),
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
  if (!flow) return null;
  const now = Date.now();
  const expiresAt = flow.expiresAt;
  const createdAt = typeof flow.createdAt === 'string' ? Date.parse(flow.createdAt) : NaN;
  const grantExpiresAt = Number(localStorage.getItem(analyticsConsentVersionKey)?.split(':')[1]);
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= now ||
      expiresAt !== grantExpiresAt || !Number.isFinite(createdAt) || createdAt > now ||
      expiresAt > createdAt + analyticsConsentMaxAge * 1000) {
    localStorage.removeItem(flowKey);
    return null;
  }
  const context = readTripIntentContext(flow.context);
  if (!context || typeof flow.id !== 'string' || !uuid.test(flow.id) || !flow.source || !sources.includes(flow.source)) return null;
  return {id: flow.id, context, source: flow.source, createdAt: new Date(createdAt).toISOString(), expiresAt,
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
