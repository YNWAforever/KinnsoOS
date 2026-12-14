import type {Environment} from '../contracts/capabilities.ts';
import {worldPlanningLabel} from '../places/world.ts';
import {resolveDestinationIdForCity} from '../seo/public-destinations.ts';
import type {PublicLanguage} from '../seo/public-language.ts';
import {parseTripIntentContext, type TripIntentContext} from './contracts.ts';

export type StudioTripIntent = {context: TripIntentContext; label: string};

export async function readStudioTripIntent(
  searchParams: URLSearchParams, locale: PublicLanguage, env: Environment, transport: typeof fetch = fetch,
): Promise<StudioTripIntent | null> {
  const selected = parseTripIntentContext(searchParams, locale);
  if (!selected) return null;
  const label = worldPlanningLabel(selected.cityId, selected.placeId, selected.locale);
  if (!label) return null;

  const destinationId = await resolveDestinationIdForCity(selected.cityId, env, transport);
  return {context: {...selected, destinationId}, label};
}
