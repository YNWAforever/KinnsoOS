import type { Environment } from '../contracts/capabilities.ts';
import type { TripIntentContext } from '../journey-flow/contracts.ts';
import { readStudioTripIntent, type StudioTripIntent } from '../journey-flow/studio-context.ts';
import type { PublicLanguage } from '../seo/public-language.ts';
import type { RpcClient } from '../telemetry/repository.ts';
import { getTravellerPilotDestinations, isReviewedTravellerPilotPlace } from './traveller-access.ts';

export type TravellerPilotRequestAccess = {
  client: RpcClient | null;
  destinations: ReadonlyMap<string, string>;
};

/** Empty configuration keeps the ordinary public experience; any configured pilot fails closed. */
export function travellerPilotConfigured(env: Environment): boolean {
  return [env.KINNSO_TRAVELLER_PILOT_RUN_ID, env.KINNSO_TRAVELLER_PILOT_CITY_IDS].some(
    value => typeof value === 'string' && value.trim().length > 0,
  );
}

export function approvedTravellerPilotDestination(
  destinations: ReadonlyMap<string, string> | null | undefined,
  cityId: string,
  destinationId: string | null | undefined,
): string | null {
  if (!destinations || !destinationId) return null;
  const current = destinations.get(cityId);
  return current && current.toLowerCase() === destinationId.toLowerCase() ? current : null;
}

export function approvedTravellerPilotTripDestination(
  destinations: ReadonlyMap<string, string> | null | undefined,
  destinationId: string | null | undefined,
): string | null {
  if (!destinations || !destinationId) return null;
  for (const current of destinations.values()) {
    if (current.toLowerCase() === destinationId.toLowerCase()) return current;
  }
  return null;
}

async function requestClient(): Promise<RpcClient | null> {
  const { serverClient } = await import('../supabase/server');
  return serverClient();
}

export async function readTravellerPilotRequestAccess(
  env: Environment,
  transport: typeof fetch = fetch,
  client?: RpcClient | null,
): Promise<TravellerPilotRequestAccess | null> {
  if (!travellerPilotConfigured(env)) return null;
  try {
    const session = client === undefined ? await requestClient() : client;
    const destinations = await getTravellerPilotDestinations(session, env, transport);
    return destinations ? { client: session, destinations } : null;
  } catch {
    return null;
  }
}

export async function readTravellerPilotStudioIntent(
  searchParams: URLSearchParams,
  locale: PublicLanguage,
  env: Environment,
  transport: typeof fetch = fetch,
  client?: RpcClient | null,
): Promise<StudioTripIntent | null> {
  const entry = await readStudioTripIntent(searchParams, locale, env, transport);
  if (!travellerPilotConfigured(env)) return entry;
  if (!entry?.context.destinationId) return null;
  try {
    const session = client === undefined ? await requestClient() : client;
    const access = await readTravellerPilotRequestAccess(env, transport, session);
    const destinationId = approvedTravellerPilotDestination(
      access?.destinations, entry.context.cityId, entry.context.destinationId,
    );
    if (!access || !destinationId) return null;
    const context: TripIntentContext = { ...entry.context, destinationId };
    if (context.planSource === 'place' &&
        !await isReviewedTravellerPilotPlace(access.client, env, context)) return null;
    return { ...entry, context };
  } catch {
    return null;
  }
}
