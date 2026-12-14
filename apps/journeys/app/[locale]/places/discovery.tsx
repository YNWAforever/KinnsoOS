import {cache} from 'react';
import type {Notes} from './PlanningNotes';
import {nativePath} from '../../../lib/editorial/copies';
import {readArchive, type Reading} from '../../../lib/editorial/archive';
import {activeWorldDirectory} from '../../../lib/places/world';
import type {WorldPlace} from '../../../lib/places/world-types';
import {cityEligible, readingCities} from '../../../lib/seo/discovery-index';
import {CONSOLIDATED_ORIGIN, PUBLIC_ORIGIN} from '../../../lib/seo/migration-policy';
import {authoredLanguage, contentLanguage, type PublicLanguage} from '../../../lib/seo/public-language';
import {discoveryCopy} from './discovery-copy';
import {labels} from './labels';
import {Icon} from './presentation';
import styles from './places.module.css';

// Share the same visibility snapshot between metadata and markup for this request only.
export const directory = cache(async (locale: PublicLanguage, cityId?: string) =>
  activeWorldDirectory(locale, process.env, fetch, cityId).catch(() => null));

export function cityPath(id: string) {
  return '/places/cities/' + id.toLowerCase();
}

export function detailPath(locale: PublicLanguage, place: WorldPlace) {
  return '/' + locale + '/places/' + encodeURIComponent(place.slug);
}

export const archiveResults = cache(async (locale: PublicLanguage, query: string) => {
  const archive = await readArchive(locale);
  return {
    source: archive.source, checkedOn: archive.checkedOn,
    rows: sourceArticles(archive.search(query), locale),
  };
});

export async function archiveRows(locale: PublicLanguage) {
  return (await archiveResults(locale, '')).rows;
}

export async function relatedReadings(locale: PublicLanguage, cityId: string) {
  const rows = (await archiveRows(locale)).filter(row => row.cityIds.includes(cityId));
  return {rows: rows.slice(0, 3), total: rows.length};
}

export function cityLinks(places: Array<WorldPlace & {cityId: string}>, locale: PublicLanguage, rows: Reading[]) {
  const related = readingCities(rows, locale);
  const cities = new Map<string, typeof places>();
  for (const place of places) {
    const group = cities.get(place.cityId) ?? [];
    group.push(place);
    cities.set(place.cityId, group);
  }
  return [...cities].filter(([id, group]) => cityEligible(id, locale, group, related))
    .map(([id, group]) => ({id, name: group[0].city, count: group.length}))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

export function CityList({cities, locale}: {cities: ReturnType<typeof cityLinks>; locale: PublicLanguage}) {
  if (!cities.length) return null;
  const list = (group: typeof cities) => <ul className={styles.cityList}>
    {group.map(({id, name, count}) => <li key={id}>
      <a href={'/' + locale + cityPath(id)}><bdi>{name}</bdi><span>{count.toLocaleString(locale)}</span></a>
    </li>)}
  </ul>;
  const size = 32;
  return <section id="cities" aria-labelledby="city-title">
    <div className={styles.summary}><h2 id="city-title">{discoveryCopy[locale].cities}</h2></div>
    {cities.length <= size ? list(cities) : Array.from({length: Math.ceil(cities.length / size)}, (_, i) => {
      const group = cities.slice(i * size, (i + 1) * size);
      return <details key={group[0].id} className={styles.cityGroup} name="city-directory">
        <summary><bdi>{group[0].name}</bdi> – <bdi>{group[group.length - 1].name}</bdi></summary>
        {list(group)}
      </details>;
    })}
  </section>;
}

type Item = {name: string; url: string; place?: WorldPlace};

function placeEntity(place: WorldPlace | undefined, url: string) {
  if (!place) return undefined;
  const {title, slug, lat, lng, sourceUrl} = place;
  const sameAs = /^q[1-9][0-9]*$/.test(slug) &&
    sourceUrl === 'https://www.wikidata.org/wiki/' + slug.toUpperCase() ? sourceUrl : undefined;
  const geo = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? {'@type':'GeoCoordinates', latitude:lat, longitude:lng} : undefined;
  return {'@type':'Place', name:title, url, sameAs, geo};
}

export function CollectionData({locale, title, description, items, city, notes, directoryPath}: {
  locale: PublicLanguage; title: string; description: string; items: Item[]; city?: string; notes?: Notes;
  directoryPath?: '/places' | '/readings';
}) {
  if (!items.length) return null;
  const origin = CONSOLIDATED_ORIGIN + '/' + locale;
  const location = city && /^Q[1-9][0-9]*$/.test(city) ? items[0].place : undefined;
  const url = city ? origin + cityPath(city) : directoryPath ? origin + directoryPath : undefined;
  const citations = notes?.flatMap(note => note.sources.map(source =>
    ({'@type':'WebPage', name:source.label, url:source.url})));
  const readingLinks = notes?.flatMap(note => note.reading ? [CONSOLIDATED_ORIGIN + note.reading.href] : []);
  const data = {
    '@context': 'https://schema.org', '@type': 'CollectionPage',
    name: title, description, inLanguage: contentLanguage(locale), url,
    about: location ? {
      '@type':'City', name:location.city, sameAs:'https://www.wikidata.org/wiki/' + city,
      containedInPlace:{'@type':'Country', name:location.country},
    } : undefined,
    citation: citations?.length ? citations : undefined,
    relatedLink: readingLinks?.length ? readingLinks : undefined,
    mainEntity: {
      '@type': 'ItemList', numberOfItems: items.length,
      itemListElement: items.map(({name, url, place}, index) => {
        const href = new URL(url, CONSOLIDATED_ORIGIN).href;
        return {'@type': 'ListItem', position: index + 1, name, url: href, item: placeEntity(place, href)};
      }),
    },
    breadcrumb: city ? {
      '@type': 'BreadcrumbList',
      itemListElement: [
        {'@type': 'ListItem', position: 1, name: labels[locale].title, item: origin + '/places'},
        {'@type': 'ListItem', position: 2, name: title, item: origin + cityPath(city)},
      ],
    } : undefined,
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{__html: JSON.stringify(data).replace(/</g, '\\u003c')}}/>;
}

// The archive validates individual posts. Only render links on the original publication's locale path.
export function sourceArticles(rows: Reading[], locale: PublicLanguage) {
  const prefix = PUBLIC_ORIGIN + '/' + authoredLanguage(locale) + '/articles/';
  return rows.filter(row => row.locale === locale &&
    row.url === (row.newsroom==='original' ? CONSOLIDATED_ORIGIN+'/'+locale+'/articles/' : prefix)+row.id);
}

export function ReadingList({rows, locale}: {rows: Reading[]; locale: PublicLanguage}) {
  const date = new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeZone: 'UTC'});
  return <ul className={styles.readings}>
    {rows.map(row => {
      const local = nativePath(row);
      return <li key={row.id} className={local ? styles.localReading : undefined}>
      <a href={local ?? row.url} rel={local ? undefined : 'external noreferrer'}>
        <span>
          <strong><bdi>{row.title}</bdi></strong>
          {row.date && <time dateTime={row.date}>{date.format(new Date(row.date))}</time>}
        </span>
        {!local && <span className={styles.source}>{discoveryCopy[locale].source}<Icon name="external"/></span>}
      </a>
      {local && row.newsroom!=='original' && <a href={row.url} className={styles.source} rel="external noreferrer">
        {discoveryCopy[locale].source}<Icon name="external"/>
      </a>}
    </li>;})}
  </ul>;
}

export function Related({cityId, city, locale, articles}: {
  cityId: string; city: string; locale: PublicLanguage; articles: Awaited<ReturnType<typeof relatedReadings>>;
}) {
  const copy = discoveryCopy[locale];
  const {rows, total} = articles;
  if (!rows.length) return null;
  return <section aria-labelledby="related-title" id="related">
    <div className={styles.summary}>
      <h2 id="related-title">{copy.related(city)} <span>{total.toLocaleString(locale)}</span></h2>
      <a className={styles.link} href={'/' + locale + '/readings?city=' + cityId.toLowerCase()}>{copy.all}<Icon name="next"/></a>
    </div>
    <ReadingList rows={rows} locale={locale}/>
  </section>;
}

export function Pagination({page, hasMore, href, locale}: {
  page: number; hasMore: boolean; href: (page: number) => string; locale: PublicLanguage;
}) {
  if (page === 1 && !hasMore) return null;
  const text = labels[locale];
  return <nav className={styles.pagination} aria-label={text.page}>
    {page > 1 && <a rel="prev" href={href(page - 1)}><Icon name="back"/>{text.previous}</a>}
    <span aria-current="page">{text.page} {page.toLocaleString(locale)}</span>
    {hasMore && <a rel="next" href={href(page + 1)}>{text.next}<Icon name="next"/></a>}
  </nav>;
}
