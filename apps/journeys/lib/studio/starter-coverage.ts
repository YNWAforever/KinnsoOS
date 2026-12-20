import type { DraftPayload } from '../creators/contracts';
import type { PublicLanguage } from '../seo/public-language';
import type { StarterPublishedCoverage } from './starter-supply';

export type StarterCoverageRoute = {
  key: string;
  locale: PublicLanguage;
  route: string;
  city: string;
  stops: { placeId: string; title: string }[];
  publishedCoverage?: StarterPublishedCoverage;
};

export type CoveredStarterRoute = {
  route: StarterCoverageRoute;
  matchedPlaceIds: string[];
  coveredStopCount: number;
  totalStopCount: number;
};

type Draft = Pick<DraftPayload, 'content'>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function placeIds(stops: readonly { placeId: string | null }[]) {
  const ids = new Set<string>();
  for (const { placeId } of stops) {
    if (typeof placeId === 'string' && uuid.test(placeId)) ids.add(placeId.toLowerCase());
  }
  return ids;
}

export function draftPlaceIds(payload: Draft) {
  return placeIds(payload.content.days.flatMap(day => day.stops));
}

export function reviewedStarterCoverage(routes: readonly StarterCoverageRoute[], payload: Draft): CoveredStarterRoute[] {
  const selected = draftPlaceIds(payload);
  return routes.flatMap(route => {
    const ids = placeIds(route.stops);
    const matchedPlaceIds = [...ids].filter(id => selected.has(id));
    return matchedPlaceIds.length
      ? [{ route, matchedPlaceIds, coveredStopCount: matchedPlaceIds.length, totalStopCount: ids.size }]
      : [];
  });
}
