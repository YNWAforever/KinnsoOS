import recipes from './starters.json' with {type:'json'};
import {readArchive, type Reading} from './archive.ts';
import {searchWorldPlaces} from '../places/world.ts';
import type {WorldPlace} from '../places/world-types.ts';
import {authoredLanguage, publicAccountLanguage, type PublicLanguage} from '../seo/public-language.ts';

type Route = (typeof recipes)[number];
type Plan = Route & {article: Reading};

function match(row: Route, articles: Reading[]): Plan | null {
  const article = articles.find(item => item.id === row.id && item.locale === row.locale);
  if (!article || article.url !== 'https://www.kinnso.ai/' + authoredLanguage(row.locale) + '/articles/' + row.id ||
      (!article.newsroom && article.title !== row.original && article.title !== row.title)) return null;
  return {...row, article: article.newsroom ? article : {...article, title: row.title}};
}

// Both entry points resolve an exact edition against the current withdrawal-filtered archive.
export async function resolveGuideStarter(key: string, locale: PublicLanguage, env: Record<string,string|undefined> = process.env) {
  const row = recipes.find(item => item.key === key && item.locale === locale);
  if (!row) return null;
  return match(row, (await readArchive(locale, env)).search(''));
}

export function starterLink(row: Plan) {
  const locale = row.article.locale;
  return '/' + publicAccountLanguage(locale) + '/studio/guides/new?' +
    new URLSearchParams({starter: row.key, lang: locale});
}

export async function publicStarters(locale: PublicLanguage, articles: Reading[], placeId?: string,
  env: Record<string,string|undefined> = process.env, transport: typeof fetch = fetch) {
  const plans = recipes.filter(row => row.locale === locale && (!placeId || row.placeIds.includes(placeId)))
    .map(row => match(row, articles)).filter((row): row is Plan => !!row);
  if (!plans.length) return [];
  const ids = Array.from(new Set(plans.flatMap(row => row.placeIds)));
  const places = await searchWorldPlaces({locale, ids}, env, transport);
  if (places.status !== 'ready') return [];
  const active = new Map(places.items.map(place => [place.id, place]));
  return plans.flatMap(plan => {
    const stops = plan.placeIds.map(id => active.get(id)).filter((p): p is WorldPlace => !!p);
    if (stops.length !== plan.placeIds.length || !stops.every(p => p.cityId && plan.article.cityIds.includes(p.cityId))) return [];
    return [{...plan, stops, href: starterLink(plan)}];
  });
}
