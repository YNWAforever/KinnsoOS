import {publicLanguage} from '../seo/public-language.ts';
import type {DraftPayload} from './contracts';

export type GuideStarter = {
  route: string;
  article: {title: string; url: string};
  stops: {placeId: string; title: string; city: string}[];
};

export function parseGuideStarter(params: URLSearchParams) {
  const key = params.get('starter');
  const locale = publicLanguage(params.get('lang') ?? '');
  if (params.size !== 2 || !locale || !key || !/^[a-z0-9][a-z0-9_-]{0,119}$/.test(key)) return null;
  return {key, locale};
}

// Only editable text and verified place identities enter the manual draft.
// The author supplies their own summary, descriptions, and directions.
export function starterDraft({route, stops}: GuideStarter): DraftPayload {
  const city = [...new Set(stops.map(stop => stop.city))].join(', ');
  return {
    title: route,
    city: city.length <= 120 ? city : '',
    summary: '',
    content: {days: [{
      offset: 0, title: '',
      stops: stops.map(({placeId, title}) => ({
        walkStopId: crypto.randomUUID(), placeId, title, description: '',
        startMinuteOfDay: null, durationMinutes: null,
      })),
    }]},
  };
}
