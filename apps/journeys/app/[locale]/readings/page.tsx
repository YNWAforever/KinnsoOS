import type {Metadata} from 'next';
import {readingLink} from '../../../lib/editorial/copies';
import {redirect} from 'next/navigation';
import {planningNotes, renderPlanningNotes} from '../places/PlanningNotes';
import {renderArticleRoutes} from '../places/ArticleRoutes';
import {discoveryMetadata} from '../../../lib/seo/discovery-index';
import {journeyMeasurementEnabled} from '../../../lib/journey-flow/consent';
import {readTravellerPilotRequestAccess, travellerTripIntentMode} from '../../../lib/pilot/traveller-request';
import type {PublicLanguage} from '../../../lib/seo/public-language';
import {archiveResults, CityList, cityLinks, cityPath, CollectionData, directory, Pagination, ReadingList} from '../places/discovery';
import {discoveryCopy} from '../places/discovery-copy';
import {labels} from '../places/labels';
import {Atlas, Icon, PlacesFrame} from '../places/presentation';
import {languageOf, type SearchParams} from '../places/query';
import styles from '../places/places.module.css';

type Props = {params: Promise<{locale: string}>; searchParams: Promise<SearchParams>};
const limit = 12;

const cityFilter: Record<PublicLanguage, {active: string; remove: string}> = {
  en: {active: 'City filter active', remove: 'Remove city filter'},
  'zh-HK': {active: '已按城市篩選', remove: '清除城市篩選'},
  'zh-tw': {active: '已依城市篩選', remove: '移除城市篩選'},
  'zh-cn': {active: '已按城市筛选', remove: '清除城市筛选'},
  ja: {active: '都市で絞り込み中', remove: '都市の絞り込みを解除'},
  ko: {active: '도시 필터 적용 중', remove: '도시 필터 해제'},
  th: {active: 'กรองตามเมืองอยู่', remove: 'ล้างตัวกรองเมือง'},
};

export async function generateMetadata({params, searchParams}: Props): Promise<Metadata> {
  const locale = languageOf((await params).locale);
  const copy = discoveryCopy[locale];
  const eligible = Object.keys(await searchParams).length === 0 && (await archiveResults(locale, '')).rows.length >= limit;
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
  const archive = await archiveResults(locale, q);
  const unavailable = archive.source === 'unavailable';
  const matches = query ? archive.rows : [];
  const rows = city ? matches.filter(row => row.cityIds.includes(city.toUpperCase())) : matches;
  const lastPage = Math.ceil(rows.length / limit);
  if (lastPage > 0 && page > lastPage) redirect(base + archivePath(q, city, lastPage));
  if (query && fields.q !== undefined && !q) redirect(base + archivePath(q, city, page));

  const text = labels[locale];
  const copy = discoveryCopy[locale];
  const start = (page - 1) * limit;
  const items = rows.slice(start, start + limit);
  const showCities = query && !q && !city && page === 1 && rows.length > 0;
  const places = !unavailable && (city || showCities) ? await directory(locale) : null;
  const location = city && places?.find(place => place.cityId === city.toUpperCase());
  const cities = showCities ? cityLinks(places ?? [], locale, rows) : [];
  const clean = Object.keys(fields).length === 0;
  const notes = clean && rows.length >= limit ? planningNotes(locale, rows, new Set(cities.map(c => c.id))) : [];
  const mode = travellerTripIntentMode(process.env);
  const pilotDestinations = mode === 'public' ? undefined :
    mode === 'pilot' && notes.length && process.env.KINNSO_TRIP_INTENT_LOOP_ENABLED === 'true'
      ? (await readTravellerPilotRequestAccess(process.env))?.destinations ?? null
      : null;
  const title = location ? copy.related(location.city) : copy.archive;
  // The target language may have fewer matches, so switch languages on the first page.
  return <PlacesFrame locale={locale} path={archivePath(q, city, 1)} journeyMeasurementEnabled={journeyMeasurementEnabled(process.env)}>
    <main data-testid="readings" data-archive-source={archive.source} data-archive-checked={archive.checkedOn}>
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
      {await renderPlanningNotes({
        items: notes, locale,
        ...(pilotDestinations === undefined ? {} : {pilotDestinations}),
      })}
      <section aria-labelledby="reading-results">
        <div className={styles.summary}>
          <h2 id="reading-results">{!query ? text.invalid : unavailable ? copy.unavailable : items.length
            ? <>{text.results} <span>{rows.length.toLocaleString(locale)}</span></> : copy.empty}</h2>
          {unavailable && query ? <a className={styles.link} href={base + archivePath(q, city, page)}>{text.retry}</a>
            : city && !location ? <div className={styles.links}>
            <span>{cityFilter[locale].active}</span>
            <a className={styles.link} href={base + archivePath(q, '', 1)}>{cityFilter[locale].remove}</a>
          </div> : (!query || q || city || page > 1) && <a className={styles.link} href={base + '/readings'}>{text.clear}</a>}
        </div>
        {items.length > 0 && <ReadingList locale={locale} rows={items}/>}
        {items.length > 0 && <Pagination locale={locale} page={page} hasMore={page < lastPage}
          href={next => base + archivePath(q, city, next)}/>}
      </section>
      {query && page === 1 && (locale !== 'ja' || Boolean(q || city)) &&
        await renderArticleRoutes({locale, articles: q || city ? items : rows})}
      <CityList cities={cities} locale={locale}/>
      <CollectionData directoryPath={clean ? '/readings' : undefined} notes={notes} locale={locale} title={title} description={copy.intro}
        items={items.map(row => ({name: row.title, url: readingLink(row)}))}/>
    </main>
  </PlacesFrame>;
}
