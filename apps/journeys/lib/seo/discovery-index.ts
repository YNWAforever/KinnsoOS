import type {Metadata, MetadataRoute} from 'next';
import {headers} from 'next/headers';
import {readArchive, type Reading} from '../editorial/archive';
import {activeWorldDirectory} from '../places/world';
import type {WorldPlace} from '../places/world-types';
import {CONSOLIDATED_ORIGIN, migrationRobots, PUBLIC_ORIGIN} from './migration-policy';
import {authoredLanguage, publicLanguages, type PublicLanguage} from './public-language';

const canonicalHost = new URL(CONSOLIDATED_ORIGIN).host;
const cityKey = /^Q[1-9]\d*$/;
const discoveryPath = /^\/(?:places(?:\/cities\/q[1-9]\d*)?|readings)$/;
const minimumDirectorySize = 12;
const minimumCitySize = 5;

export async function discoveryEnabled(): Promise<boolean> {
  if (process.env.KINNSO_PUBLIC_DISCOVERY_ENABLED !== 'true' ||
      process.env.NODE_ENV !== 'production' || process.env.VERCEL_ENV !== 'production' ||
      (process.env.VERCEL_TARGET_ENV !== undefined && process.env.VERCEL_TARGET_ENV !== 'production')) return false;
  try {
    const request = await headers();
    return request.get('host') === canonicalHost &&
      (request.get('x-forwarded-host') ?? canonicalHost) === canonicalHost &&
      (request.get('x-forwarded-proto') ?? 'https') === 'https';
  } catch {
    return false;
  }
}

function localizedReading(row: Reading, locale: PublicLanguage) {
  return row.locale === locale &&
    row.url === PUBLIC_ORIGIN + '/' + authoredLanguage(locale) + '/articles/' + row.id;
}

export function readingCities(rows: Reading[], locale: PublicLanguage) {
  return new Set(rows.filter(row => localizedReading(row, locale)).flatMap(row => row.cityIds));
}

export function cityEligible(cityId: string, locale: PublicLanguage, places: WorldPlace[], cities: ReadonlySet<string>): boolean {
  try {
    if (!publicLanguages.includes(locale) || !cityKey.test(cityId) ||
        !places.every(place => place.cityId === cityId) ||
        new Set(places.map(place => place.id)).size < minimumCitySize) return false;
    return cities.has(cityId);
  } catch {
    return false;
  }
}

function canonical(locale: PublicLanguage, path: string) {
  return CONSOLIDATED_ORIGIN + '/' + locale + path;
}

function alternates(path: string, locales: readonly PublicLanguage[]) {
  const variants = publicLanguages.filter(locale => locales.includes(locale));
  return variants.length > 1
    ? {languages:Object.fromEntries(variants.map(locale => [locale, canonical(locale, path)]))}
    : {};
}

// Pages own the searchParams check and must supply only proven localized siblings.
export async function discoveryMetadata({locale, path, title, description, eligible, languages}: {
  locale: PublicLanguage;
  path: string;
  title: string;
  description: string;
  eligible: boolean;
  languages?: PublicLanguage[];
}): Promise<Metadata> {
  if (eligible !== true || !publicLanguages.includes(locale) || typeof path !== 'string' ||
      !discoveryPath.test(path) || !await discoveryEnabled()) {
    return {title, description, robots:migrationRobots()};
  }
  return {
    title, description, robots:{index:true, follow:true},
    openGraph:{type:'website', siteName:'Kinnso', title, description, url:canonical(locale, path),
      locale:({'zh-HK':'zh_HK','zh-tw':'zh_TW','zh-cn':'zh_CN',en:'en_US',ko:'ko_KR',ja:'ja_JP',th:'th_TH'})[locale]},
    twitter:{card:'summary', title, description},
    alternates:{canonical:canonical(locale, path), ...alternates(path, [locale, ...(Array.isArray(languages) ? languages : [])])},
  };
}

// Both metadata routes use this exact inventory. Visibility is independent of label language.
export async function discoverySitemap(): Promise<MetadataRoute.Sitemap> {
  if (!await discoveryEnabled()) return [];
  try {
    // A visibility outage excludes all places and cities. The verified archive is independent.
    const places = await activeWorldDirectory('en', process.env).catch(() => []);
    const cities = new Map<string, Set<string>>();
    for (const {id, cityId} of places) {
      if (!cityKey.test(cityId)) continue;
      const ids = cities.get(cityId) ?? new Set<string>();
      ids.add(id);
      cities.set(cityId, ids);
    }

    const entries: MetadataRoute.Sitemap = [];
    function add(path: string, locales: readonly PublicLanguage[]) {
      const links = alternates(path, locales);
      for (const locale of locales) {
        entries.push({url:canonical(locale, path), ...(links.languages && {alternates:links})});
      }
    }
    if (places.length >= minimumDirectorySize) add('/places', publicLanguages);

    // Scan each verified archive once, avoiding a separate lookup per city and language.
    const archives: PublicLanguage[] = [];
    const related = new Map<string, PublicLanguage[]>();
    const snapshots = await Promise.all(publicLanguages.map(locale => readArchive(locale)));
    for (const [i, locale] of publicLanguages.entries()) {
      const rows = snapshots[i].search('').filter(row => localizedReading(row, locale));
      if (rows.length >= minimumDirectorySize) archives.push(locale);
      for (const cityId of new Set(rows.flatMap(row => row.cityIds))) {
        if ((cities.get(cityId)?.size ?? 0) < minimumCitySize) continue;
        const languages = related.get(cityId) ?? [];
        languages.push(locale);
        related.set(cityId, languages);
      }
    }
    add('/readings', archives);
    for (const [cityId, locales] of related) add('/places/cities/' + cityId.toLowerCase(), locales);
    return entries;
  } catch {
    return [];
  }
}
