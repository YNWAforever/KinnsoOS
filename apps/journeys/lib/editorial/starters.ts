import recipes from './starters.json' with {type:'json'};
import {readArchive, type Reading} from './archive.ts';
import type {Environment} from '../contracts/capabilities.ts';
import world from '../places/world-data.json' with {type:'json'};
import {searchWorldPlaces} from '../places/world.ts';
import type {WorldPlace} from '../places/world-types.ts';
import {authoredLanguage, publicAccountLanguage, type PublicLanguage} from '../seo/public-language.ts';

type Route = (typeof recipes)[number];
type Plan = Route & {article: Reading};

export type ValidatedStarter = Plan & {stops: WorldPlace[], directions: string[], href: string};
export type StarterInventory = {status: 'ready', items: ValidatedStarter[]} | {status: 'unavailable', items: []};

const cities: Record<string, {names: Partial<Record<PublicLanguage, string>>}> = world.cities;

function match(row: Route, articles: Reading[]): Plan | null {
  const article = articles.find(item => item.id === row.id && item.locale === row.locale);
  if (!article || article.newsroom === 'original' ||
      article.url !== 'https://www.kinnso.ai/' + authoredLanguage(row.locale) + '/articles/' + row.id ||
      (!article.newsroom && article.title !== row.original && article.title !== row.title)) return null;
  return {...row, article: article.newsroom ? article : {...article, title: row.title}};
}

export function starterLink(row: Plan) {
  const locale = row.article.locale;
  return '/' + publicAccountLanguage(locale) + '/studio/guides/new?' +
    new URLSearchParams({starter: row.key, lang: locale});
}

export async function readStarterInventory(locale: PublicLanguage,
  scope: {articles?: Reading[], placeId?: string, key?: string} = {},
  env: Environment = process.env, transport: typeof fetch = fetch): Promise<StarterInventory> {
  const routes = recipes.filter(row => row.locale === locale &&
    (scope.key === undefined || row.key === scope.key) && (!scope.placeId || row.placeIds.includes(scope.placeId)));
  if (!routes.length) return {status: 'ready', items: []};

  try {
    let articles = scope.articles;
    if (articles === undefined) {
      const archive = await readArchive(locale, env);
      // During an upstream outage, the workspace can still list local originals.
      if (archive.source === 'unavailable' || archive.source === 'workspace') return {status: 'unavailable', items: []};
      articles = archive.search('');
    }

    const plans = routes.flatMap(row => {
      if (!row.route.trim() || row.route.length > 200 || !row.placeIds.length ||
          row.placeIds.some(id => !id.trim()) || new Set(row.placeIds).size !== row.placeIds.length) return [];
      const plan = match(row, articles);
      return plan ? [plan] : [];
    });
    if (!plans.length) return {status: 'ready', items: []};

    const ids = [...new Set(plans.flatMap(plan => plan.placeIds))];
    const places = await searchWorldPlaces({locale, ids}, env, transport);
    if (places.status !== 'ready') return {status: 'unavailable', items: []};

    const active = new Map(places.items.map(place => [place.id, place]));
    const items = plans.flatMap(plan => {
      const stops = plan.placeIds.map(id => active.get(id)).filter((stop): stop is WorldPlace => stop !== undefined);
      const cityId = stops[0]?.cityId;
      if (!cityId || stops.length !== plan.placeIds.length || !plan.article.cityIds.includes(cityId)) return [];
      const cityName = cities[cityId]?.names[locale];
      if (!cityName?.trim() || !stops.every(stop => stop.cityId === cityId && stop.city === cityName &&
          stop.language === locale && stop.title.trim() && stop.title.length <= 200)) return [];
      const directions = plan.directions === undefined ? [] : plan.directions;
      if (!Array.isArray(directions) || (plan.directions !== undefined && !directions.length) ||
          directions.length > 8 || directions.some(direction => typeof direction !== 'string' ||
            !direction.trim() || direction.length > 200 ||
            stops.some(stop => stop.title.trim() === direction.trim())) ||
          new Set(directions.map(direction => direction.trim())).size !== directions.length) return [];
      return [{...plan, stops, directions, href: starterLink(plan)}];
    });
    return {status: 'ready', items};
  } catch {
    return {status: 'unavailable', items: []};
  }
}

export async function publicStarters(locale: PublicLanguage, articles: Reading[], placeId?: string,
  env?: Environment, transport?: typeof fetch) {
  return (await readStarterInventory(locale, {articles, placeId}, env, transport)).items;
}

export async function resolveGuideStarter(key: string, locale: PublicLanguage,
  env?: Environment, transport?: typeof fetch): Promise<ValidatedStarter | null> {
  const inventory = await readStarterInventory(locale, {key}, env, transport);
  if (inventory.status === 'unavailable') throw new Error('starter_inventory_unavailable');
  return inventory.items[0] ?? null;
}
