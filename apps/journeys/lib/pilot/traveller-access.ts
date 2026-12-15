import { uuid } from '../api/validation.ts';
import type { Environment } from '../contracts/capabilities.ts';
import type { PilotSelfRunView } from '../contracts/pilot.ts';
import { readTripIntentContext, type TripIntentContext } from '../journey-flow/contracts.ts';
import { readStudioTripIntent, reviewedTripIntentSelection } from '../journey-flow/studio-context.ts';
import { resolveDestinationIdForCityResult } from '../seo/public-destinations.ts';
import type { PublicLanguage } from '../seo/public-language.ts';
import { readTripGuideMatches } from '../seo/trip-guide-matches.ts';
import type { RpcClient } from '../telemetry/repository.ts';

const qid = /^Q[1-9][0-9]{0,10}$/;

export type TravellerPilotDestinationAccess =
  | { status: 'denied' }
  | { status: 'unavailable' }
  | { status: 'ready'; destinations: ReadonlyMap<string, string> };

async function pilotPermission(
  client: RpcClient | null, runId: PilotSelfRunView['id'] | undefined,
  place?: { cityId: string; id: string; qid: string },
): Promise<boolean> {
  if (!client || !uuid(runId)) return false;
  try {
    const result = place
      ? await client.rpc('is_kinnso_traveller_pilot_place', {
          p_run_id: runId, p_city_qid: place.cityId, p_place_id: place.id, p_place_qid: place.qid,
        })
      : await client.rpc('can_use_kinnso_traveller_pilot', { p_run_id: runId });
    return result.error === null && result.data === true;
  } catch {
    return false;
  }
}

async function resolveTravellerPilotDestinations(
  client: RpcClient | null, env: Environment, transport: typeof fetch = fetch,
): Promise<TravellerPilotDestinationAccess> {
  const configured = env.KINNSO_TRAVELLER_PILOT_CITY_IDS;
  if (typeof configured !== 'string') return { status: 'denied' };
  const cities = [...new Set(configured.split(',').map(city => city.trim()))];
  if (!cities.every(city => qid.test(city))) return { status: 'denied' };
  if (!await pilotPermission(client, env.KINNSO_TRAVELLER_PILOT_RUN_ID)) return { status: 'denied' };

  const mappings = await Promise.all(cities.map(city => resolveDestinationIdForCityResult(city, env, transport)));
  if (mappings.some(mapping => mapping.status === 'unavailable')) return { status: 'unavailable' };
  const destinations = new Map<string, string>();
  for (const [index, city] of cities.entries()) {
    const mapping = mappings[index];
    if (mapping.status === 'mapped') destinations.set(city, mapping.destinationId);
  }
  return destinations.size ? { status: 'ready', destinations } : { status: 'denied' };
}

export async function readTravellerPilotDestinationAccess(
  client: RpcClient | null, env: Environment, transport: typeof fetch = fetch,
): Promise<TravellerPilotDestinationAccess> {
  return resolveTravellerPilotDestinations(client, env, transport);
}

export async function getTravellerPilotDestinations(
  client: RpcClient | null, env: Environment, transport: typeof fetch = fetch,
): Promise<ReadonlyMap<string, string> | null> {
  const access = await resolveTravellerPilotDestinations(client, env, transport);
  return access.status === 'ready' ? access.destinations : null;
}

export async function getTravellerPilotAccess(
  client: RpcClient | null, env: Environment, transport: typeof fetch = fetch,
): Promise<ReadonlySet<string> | null> {
  const destinations = await getTravellerPilotDestinations(client, env, transport);
  return destinations ? new Set(destinations.keys()) : null;
}

export async function isReviewedTravellerPilotPlace(
  client: RpcClient | null, env: Environment, context: TripIntentContext,
): Promise<boolean> {
  const entry = readTripIntentContext(context);
  if (entry?.planSource !== 'place') return false;
  const place = reviewedTripIntentSelection(entry)?.place;
  if (!place) return false;
  return pilotPermission(client, env.KINNSO_TRAVELLER_PILOT_RUN_ID, { cityId: entry.cityId, ...place });
}

export async function reviewTravellerPilotCandidate(
  client: RpcClient | null, env: Environment, query: URLSearchParams, locale: PublicLanguage,
  transport: typeof fetch = fetch,
): Promise<{ context: TripIntentContext; guideId: string } | null> {
  const entry = await readStudioTripIntent(query, locale, env, transport);
  const context = entry?.context;
  if (!context?.destinationId || context.planSource === 'city') return null;
  const studioDestinationId = context.destinationId;
  const destinations = await getTravellerPilotDestinations(client, env, transport);
  const destinationId = destinations?.get(context.cityId);
  if (!destinationId || destinationId.toLowerCase() !== studioDestinationId.toLowerCase()) return null;
  if (context.planSource === 'place' && !await isReviewedTravellerPilotPlace(client, env, context)) return null;
  const { items } = await readTripGuideMatches(destinationId, null, env, transport);
  return items.length ? { context: { ...context, destinationId }, guideId: items[0].id } : null;
}
