import type {Environment} from '../contracts/capabilities.ts';
import {readWorldPlace, worldPlanningSelection} from '../places/world.ts';
import {reviewedPlanningTopic} from '../places/planning-notes-data.ts';
import {resolveDestinationIdForCity} from '../seo/public-destinations.ts';
import type {PublicLanguage} from '../seo/public-language.ts';
import {parseTripIntentContext, type TripIntentContext} from './contracts.ts';

export type StudioTripIntent = {context: TripIntentContext; label: string; retry?: true};

export function reviewedTripIntentSelection(context: TripIntentContext) {
  const {planSource, cityId, placeId, topic, locale} = context;
  const answer = topic && reviewedPlanningTopic(cityId, topic);
  if (planSource === 'answer' && !answer) return null;
  if (planSource === 'place' && !placeId) return null;
  const selection = worldPlanningSelection(cityId, placeId, locale);
  return selection && answer ? {...selection, label:answer.question + ' · ' + selection.label} : selection;
}

export async function readStudioTripIntent(
  searchParams: URLSearchParams, locale: PublicLanguage, env: Environment, transport: typeof fetch = fetch,
): Promise<StudioTripIntent | null> {
  const selected = parseTripIntentContext(searchParams, locale);
  if (!selected) return null;
  const reviewed = reviewedTripIntentSelection(selected);
  if (!reviewed) return null;

  if (reviewed.place) {
    try {
      const activePlace = await readWorldPlace(reviewed.place.qid.toLowerCase(), locale, env, transport);
      if (!activePlace) return null;
    } catch {
      return {context:{...selected,destinationId:null}, label:reviewed.label, retry:true};
    }
  }

  const destinationId = await resolveDestinationIdForCity(selected.cityId, env, transport);
  return {context: {...selected, destinationId}, label: reviewed.label};
}
