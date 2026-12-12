import type {Metadata} from 'next';
import {redirect} from 'next/navigation';
import {searchWorldPlaces} from '../../../lib/places/world';
import {categories, regions, type WorldQuery, type WorldResult} from '../../../lib/places/world-types';
import {migrationRobots} from '../../../lib/seo/migration-policy';
import {labels} from './labels';
import {browseQuery, languageOf, placesPath, type SearchParams} from './query';
import {Atlas, Icon, Location, PlacesFrame, Stamp, Unavailable} from './presentation';
import styles from './places.module.css';

type Props = {params: Promise<{locale: string}>; searchParams: Promise<SearchParams>};

export async function generateMetadata({params}: Props): Promise<Metadata> {
  const text = labels[languageOf((await params).locale)];
  return {title: text.title, description: text.intro, robots: migrationRobots()};
}

function Search({query}: {query: WorldQuery}) {
  const text = labels[query.locale];
  return <header className={styles.hero}>
    <Atlas/>
    <div className={styles.heading}>
      <h1>{text.title}</h1>
      <p>{text.intro}</p>
    </div>
    <form role="search" data-testid="places-search" action={`/${query.locale}/places`} method="get" className={styles.search}>
      <label>{text.keyword}
        <span><Icon name="search"/><input type="search" name="q" defaultValue={query.q}/></span>
      </label>
      <label>{text.region}
        <select name="region" defaultValue={query.region ?? ''}>
          <option value="">{text.allRegions}</option>
          {regions.map(key => <option key={key} value={key}>{text.regions[key]}</option>)}
        </select>
      </label>
      <label>{text.category}
        <select name="category" defaultValue={query.category ?? ''}>
          <option value="">{text.allCategories}</option>
          {categories.map(key => <option key={key} value={key}>{text.categories[key]}</option>)}
        </select>
      </label>
      <button type="submit" className={styles.primary}>{text.search}</button>
    </form>
  </header>;
}

function Results({result, query}: {result: WorldResult; query: WorldQuery}) {
  const {locale} = query;
  const text = labels[locale];
  const base = '/' + locale;
  const clear = <a className={styles.link} href={base + '/places'}>{text.clear}</a>;
  if (result.status === 'unavailable') return <Unavailable locale={locale} href={base + placesPath(query)}>{clear}</Unavailable>;
  if (result.status !== 'ready') return <section className={styles.notice}>
    <h2>{text.invalid}</h2>{clear}
  </section>;

  const {page, items, total, hasMore} = result;
  const pageHref = (page: number) => base + placesPath({...query, page});
  return <section aria-labelledby="places-results" data-testid="places-results">
    <div className={styles.summary}>
      <h2 id="places-results">{items.length ? <>{text.results} <span>{total.toLocaleString(locale)}</span></> : text.empty}</h2>
      {(query.q || query.region || query.category || page > 1) && clear}
    </div>
    {items.length > 0 && <ul className={styles.grid}>
      {items.map(place => <li key={place.id}>
        <article className={styles.card}>
          <div className={styles.row}>
            <Stamp category={place.category} locale={locale}/>
            <span className={styles.region}>{text.regions[place.region]}</span>
          </div>
          <h3><a data-testid="place-link" href={base + placesPath(query, place.slug)}>
            <bdi>{place.title}</bdi><Icon name="next"/>
          </a></h3>
          <Location place={place}/>
        </article>
      </li>)}
    </ul>}
    {(page > 1 || hasMore) && <nav className={styles.pagination} aria-label={text.page}>
      {page > 1 && <a rel="prev" href={pageHref(page - 1)}><Icon name="back"/>{text.previous}</a>}
      <span aria-current="page">{text.page} {page.toLocaleString(locale)}</span>
      {hasMore && <a rel="next" href={pageHref(page + 1)}>{text.next}<Icon name="next"/></a>}
    </nav>}
  </section>;
}

export default async function PlacesPage({params, searchParams}: Props) {
  const locale = languageOf((await params).locale);
  const fields = await searchParams;
  const query = browseQuery(locale, fields);
  // A plain GET form submits even its empty fields. Keep shared URLs compact.
  if (query && [fields.q, fields.region, fields.category].some(value => value === '')) {
    redirect('/' + locale + placesPath(query));
  }
  const result: WorldResult = query
    ? await searchWorldPlaces(query, process.env).catch(() => ({status: 'unavailable'} as const))
    : {status: 'invalid'};
  const current = query ?? {locale};
  return <PlacesFrame locale={locale} path={placesPath(current)}>
    <main data-testid="places-library">
      <Search query={current}/>
      <Results query={current} result={result}/>
    </main>
  </PlacesFrame>;
}
