import {publicAccountLanguage, publicLanguages, type PublicLanguage} from '../seo/public-language.ts';
import {uuid} from '../telemetry/events.ts';

export const TRIP_INTENT_SURFACES = ['place','city','answer'] as const;
export type TripIntentSurface = typeof TRIP_INTENT_SURFACES[number];

export const JOURNEY_STAGES = [
  'plan_started', 'planner_opened', 'device_trip_saved',
  'account_trip_saved', 'matched_guide_opened',
  'matched_guide_bookmarked', 'trip_returned', 'booking_interest',
] as const;
export type JourneyStage = typeof JOURNEY_STAGES[number];

export type TripIntentContext = {
  planSource: TripIntentSurface;
  cityId: string;
  destinationId: string | null;
  locale: PublicLanguage;
  placeId?: string;
  topic?: string;
};

// Use the same 11-digit bound as public Places referral routes.
const qid = /^Q[1-9][0-9]{0,10}$/;
const answerTopic = /^[a-z][a-z0-9_-]{0,115}$/;
const fields = new Set(['planSource', 'cityId', 'destinationId', 'placeId', 'topic']);

export function parseTripIntentContext(value: URLSearchParams, locale: PublicLanguage): TripIntentContext | null {
  if (!publicLanguages.includes(locale) || value.size > fields.size) return null;
  for (const key of value.keys()) {
    if (!fields.has(key) || value.getAll(key).length !== 1) return null;
  }

  const planSource = TRIP_INTENT_SURFACES.find(surface => surface === value.get('planSource'));
  const cityId = value.get('cityId');
  const destinationId = value.get('destinationId');
  const placeId = value.get('placeId');
  const topic = value.get('topic');
  if (!planSource || !cityId || !qid.test(cityId) ||
      (destinationId !== null && !uuid.test(destinationId)) ||
      (placeId !== null && (planSource !== 'place' || !qid.test(placeId))) ||
      (topic !== null && (planSource !== 'answer' || !answerTopic.test(topic)))) return null;

  return {
    planSource, cityId, destinationId, locale,
    ...(placeId === null ? {} : {placeId}),
    ...(topic === null ? {} : {topic}),
  };
}

/** Revalidate the same bounded shape when reading serialized browser state. */
export function readTripIntentContext(value: unknown): TripIntentContext | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const {locale, destinationId, ...fields} = value as Record<string, unknown>;
  if (typeof locale !== 'string' || (destinationId !== null && typeof destinationId !== 'string')) return null;
  const params = new URLSearchParams();
  if (destinationId !== null) params.set('destinationId', destinationId);
  for (const [key, field] of Object.entries(fields)) {
    if (typeof field !== 'string') return null;
    params.set(key, field);
  }
  return parseTripIntentContext(params, locale as PublicLanguage);
}

export function sameTripIntentSelection(a: TripIntentContext, b: TripIntentContext): boolean {
  return a.planSource === b.planSource && a.cityId === b.cityId && a.placeId === b.placeId && a.topic === b.topic;
}

export function makeTripIntentHref(locale: PublicLanguage, context: TripIntentContext): string {
  const path = '/' + publicAccountLanguage(locale) + '/workroom/plan';
  const {planSource, cityId, destinationId, placeId, topic} = context;
  const params = new URLSearchParams({planSource, cityId});
  if (destinationId !== null) params.set('destinationId', destinationId);
  if (placeId !== undefined) params.set('placeId', placeId);
  if (topic !== undefined) params.set('topic', topic);
  return parseTripIntentContext(params, locale) ? path + '?' + params : path;
}
