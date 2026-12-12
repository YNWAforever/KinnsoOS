import {cache} from 'react';
import {readingsForCity, type Reading} from '../../../lib/editorial/archive';
import {activeWorldDirectory} from '../../../lib/places/world';
import type {WorldPlace} from '../../../lib/places/world-types';
import {cityEligible} from '../../../lib/seo/discovery-index';
import {CONSOLIDATED_ORIGIN, PUBLIC_ORIGIN} from '../../../lib/seo/migration-policy';
import {authoredLanguage, contentLanguage, type PublicLanguage} from '../../../lib/seo/public-language';
import {discoveryCopy} from './discovery-copy';
import {labels} from './labels';
import {Icon} from './presentation';
import styles from './places.module.css';

// Share the same visibility snapshot between metadata and markup for this request only.
export const directory = cache(async (locale: PublicLanguage) =>
  activeWorldDirectory(locale, process.env).catch(() => null));

export function cityPath(id: string) {
  return '/places/cities/' + id.toLowerCase();
}

export function detailPath(locale: PublicLanguage, place: WorldPlace) {
  return '/' + locale + '/places/' + encodeURIComponent(place.slug);
}

export function cityLinks(places: Array<WorldPlace & {cityId: string}>, locale: PublicLanguage) {
  const cities = new Map<string, typeof places>();
  for (const place of places) {
    const group = cities.get(place.cityId) ?? [];
    group.push(place);
    cities.set(place.cityId, group);
  }
  return [...cities].filter(([id, group]) => cityEligible(id, locale, group))
    .map(([id, group]) => ({id, name: group[0].city, count: group.length}))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
}

export function CityList({cities, locale}: {cities: ReturnType<typeof cityLinks>; locale: PublicLanguage}) {
  if (!cities.length) return null;
  return <section id="cities" aria-labelledby="city-title">
    <div className={styles.summary}><h2 id="city-title">{discoveryCopy[locale].cities}</h2></div>
    <ul className={styles.cityList}>
      {cities.map(({id, name, count}) => <li key={id}>
        <a href={'/' + locale + cityPath(id)}><bdi>{name}</bdi><span>{count.toLocaleString(locale)}</span></a>
      </li>)}
    </ul>
  </section>;
}

type Item = {name: string; url: string};

export function CollectionData({locale, title, description, items, city}: {
  locale: PublicLanguage; title: string; description: string; items: Item[]; city?: string;
}) {
  if (!items.length) return null;
  const origin = CONSOLIDATED_ORIGIN + '/' + locale;
  const data = {
    '@context': 'https://schema.org', '@type': 'CollectionPage',
    name: title, description, inLanguage: contentLanguage(locale),
    mainEntity: {
      '@type': 'ItemList', numberOfItems: items.length,
      itemListElement: items.map(({name, url}, index) => ({
        '@type': 'ListItem', position: index + 1, name, url: new URL(url, CONSOLIDATED_ORIGIN).href,
      })),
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
  return rows.filter(row => row.locale === locale && row.url === prefix + row.id);
}

export function ReadingList({rows, locale}: {rows: Reading[]; locale: PublicLanguage}) {
  const date = new Intl.DateTimeFormat(locale, {dateStyle: 'medium', timeZone: 'UTC'});
  return <ul className={styles.readings}>
    {rows.map(row => <li key={row.id}>
      <a href={row.url} rel="external noreferrer">
        <span>
          <strong><bdi>{row.title}</bdi></strong>
          {row.date && <time dateTime={row.date}>{date.format(new Date(row.date))}</time>}
        </span>
        <span className={styles.source}>{discoveryCopy[locale].source}<Icon name="external"/></span>
      </a>
    </li>)}
  </ul>;
}

export function Related({cityId, city, locale}: {cityId: string; city: string; locale: PublicLanguage}) {
  const copy = discoveryCopy[locale];
  const rows = sourceArticles(readingsForCity(cityId, locale), locale);
  if (!rows.length) return null;
  return <section aria-labelledby="related-title" id="related">
    <div className={styles.summary}>
      <h2 id="related-title">{copy.related(city)} <span>{rows.length.toLocaleString(locale)}</span></h2>
      <a className={styles.link} href={'/' + locale + '/readings?city=' + cityId.toLowerCase()}>{copy.all}<Icon name="next"/></a>
    </div>
    <ReadingList rows={rows.slice(0, 3)} locale={locale}/>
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
