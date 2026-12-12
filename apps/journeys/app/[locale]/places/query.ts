import {notFound} from 'next/navigation';
import {categories, regions, type WorldQuery} from '../../../lib/places/world-types';
import {publicLanguage, type PublicLanguage} from '../../../lib/seo/public-language';

export type SearchParams = Record<string, string | string[] | undefined>;

export function languageOf(value: string) {
  const language = publicLanguage(value);
  if (!language) notFound();
  return language;
}

export function browseQuery(locale: PublicLanguage, params: SearchParams): WorldQuery | null {
  const {q, region, category, page = '1'} = params;
  if ([q, region, category, page].some(Array.isArray)) return null;
  const selectedRegion = regions.find(key => key === region);
  const selectedCategory = categories.find(key => key === category);
  if ((region && !selectedRegion) || (category && !selectedCategory) ||
      typeof page !== 'string' || !/^[1-9]\d*$/.test(page) || !Number.isSafeInteger(Number(page))) return null;
  const term = typeof q === 'string' ? q.trim() : '';
  return {
    locale, page: Number(page), limit: 12,
    ...(term && {q: term}),
    ...(selectedRegion && {region: selectedRegion}),
    ...(selectedCategory && {category: selectedCategory}),
  };
}

// Only the directory's own public fields can follow a visitor to a place or another language.
export function placesPath(query: WorldQuery, slug?: string) {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.region) params.set('region', query.region);
  if (query.category) params.set('category', query.category);
  if (query.page && query.page > 1) params.set('page', String(query.page));
  return '/places' + (slug ? '/' + encodeURIComponent(slug) : '') + (params.size ? '?' + params : '');
}
