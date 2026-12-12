import type {Metadata} from 'next';
import {redirect} from 'next/navigation';
import {cache} from 'react';
import {searchReadings} from '../../../lib/editorial/archive';
import {discoveryMetadata} from '../../../lib/seo/discovery-index';
import type {PublicLanguage} from '../../../lib/seo/public-language';
import {CityList, cityLinks, cityPath, CollectionData, directory, Pagination, ReadingList, sourceArticles} from '../places/discovery';
import {discoveryCopy} from '../places/discovery-copy';
import {labels} from '../places/labels';
import {Atlas, Icon, PlacesFrame} from '../places/presentation';
import {languageOf, type SearchParams} from '../places/query';
import styles from '../places/places.module.css';

type Props = {params: Promise<{locale: string}>; searchParams: Promise<SearchParams>};
const limit = 12;

const matches = cache((locale: PublicLanguage, q: string, city: string) => {
  const rows = sourceArticles(searchReadings(locale, q), locale);
  return city ? rows.filter(row => row.cityIds.includes(city.toUpperCase())) : rows;
});

export async function generateMetadata({params, searchParams}: Props): Promise<Metadata> {
  const locale = languageOf((await params).locale);
  const copy = discoveryCopy[locale];
  const eligible = Object.keys(await searchParams).length === 0 && matches(locale, '', '').length >= limit;
  return discoveryMetadata({locale, path: '/readings', title: copy.archive, description: copy.intro, eligible});
}

function parse({q = '', city = '', page = '1'}: SearchParams) {
  if (typeof q !== 'string' || q.length > 240 || Array.from(q).length > 120 ||
      /[\uFFFD\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(q) ||
      typeof city !== 'string' || (city && !/^q[1-9]\d*$/.test(city)) ||
      typeof page !== 'string' || !/^[1-9]\d{0,4}$/.test(page) || Number(page) > 10000) return null;
  return {q: q.trim(), city, page: Number(page)};
}

function archivePath(q: string, city: string, page: number) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (city) params.set('city', city);
  if (page > 1) params.set('page', String(page));
  return '/readings' + (params.size ? '?' + params : '');
}

export default async function ReadingsPage({params, searchParams}: Props) {
  const locale = languageOf((await params).locale);
  const fields = await searchParams;
  const query = parse(fields);
  const {q, city, page} = query ?? {q: '', city: '', page: 1};
  const base = '/' + locale;
  const path = archivePath(q, city, page);
  if (query && fields.q !== undefined && !q) redirect(base + path);

  const text = labels[locale];
  const copy = discoveryCopy[locale];
  const rows = query ? matches(locale, q, city) : [];
  const start = (page - 1) * limit;
  const items = rows.slice(start, start + limit);
  const showCities = query && !q && !city && page === 1 && rows.length > 0;
  const places = city || showCities ? await directory(locale) : null;
  const location = city && places?.find(place => place.cityId === city.toUpperCase());
  const cities = showCities ? cityLinks(places ?? [], locale) : [];
  const title = location ? copy.related(location.city) : copy.archive;
  return <PlacesFrame locale={locale} path={path}>
    <main data-testid="readings">
      <div className={styles.links}>
        <a className={styles.link} href={base + '/places'}><Icon name="back"/>{text.title}</a>
        {location && <a className={styles.link} href={base + cityPath(city)}>{copy.collection(location.city)}<Icon name="next"/></a>}
      </div>
      <header className={styles.hero}>
        <Atlas/>
        <div className={styles.heading}>
          <h1>{title}</h1>
          <p>{copy.intro}</p>
          {cities.length > 0 && <a className={styles.link} href="#cities">{copy.cities}</a>}
        </div>
        <form role="search" action={base + '/readings'} method="get" className={styles.search + ' ' + styles.archiveSearch}>
          <label>{copy.keyword}
            <span><Icon name="search"/><input type="search" name="q" defaultValue={q} maxLength={120}/></span>
          </label>
          {city && <input type="hidden" name="city" value={city}/>}
          <button type="submit" className={styles.primary}>{text.search}</button>
        </form>
      </header>
      <section aria-labelledby="reading-results">
        <div className={styles.summary}>
          <h2 id="reading-results">{!query ? text.invalid : items.length
            ? <>{text.results} <span>{rows.length.toLocaleString(locale)}</span></> : copy.empty}</h2>
          {(!query || q || city || page > 1) && <a className={styles.link} href={base + '/readings'}>{text.clear}</a>}
        </div>
        {items.length > 0 && <ReadingList locale={locale} rows={items}/>}
        <Pagination locale={locale} page={page} hasMore={start + limit < rows.length}
          href={next => base + archivePath(q, city, next)}/>
      </section>
      <CityList cities={cities} locale={locale}/>
      <CollectionData locale={locale} title={title} description={copy.intro}
        items={items.map(row => ({name: row.title, url: row.url}))}/>
    </main>
  </PlacesFrame>;
}
