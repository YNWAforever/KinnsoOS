import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {cache} from 'react';
import {categories, type WorldPlace} from '../../../../../lib/places/world-types';
import {cityEligible, discoveryMetadata, readingCities} from '../../../../../lib/seo/discovery-index';
import type {TripIntentContext} from '../../../../../lib/journey-flow/contracts';
import {journeyMeasurementEnabled} from '../../../../../lib/journey-flow/consent';
import {
  readTravellerPilotRequestAccess, travellerPilotConfigured,
} from '../../../../../lib/pilot/traveller-request';
import {resolveDestinationIdForCity} from '../../../../../lib/seo/public-destinations';
import {TripIntentAction} from '../../../../travel/TripIntentAction';
import type {PublicLanguage} from '../../../../../lib/seo/public-language';
import {citySummary} from '../../city-summary';
import {planningNotes, renderPlanningNotes} from '../../PlanningNotes';
import {archiveRows, cityPath, CollectionData, detailPath, directory, Related, relatedReadings} from '../../discovery';
import {discoveryCopy} from '../../discovery-copy';
import {labels} from '../../labels';
import {Atlas, Icon, PlacesFrame, Stamp, Unavailable} from '../../presentation';
import {languageOf, type SearchParams} from '../../query';
import styles from '../../places.module.css';

type Props = {params: Promise<{locale: string; city: string}>; searchParams: Promise<SearchParams>};

const collection = cache(async (locale: PublicLanguage, city: string) => {
  if (!/^q[1-9]\d*$/.test(city)) notFound();
  const id = city.toUpperCase();
  const places = (await directory(locale,id))?.filter(place => place.cityId === id);
  if (!places) return null;
  if (!places.length) notFound();
  const copy = discoveryCopy[locale];
  const examples = [...new Set(places.map(place => place.title))].slice(0, 3);
  const names = new Intl.ListFormat(locale).format(examples);
  const first = places[0];
  const title = copy.collection(first.city) + (first.country && first.city !== first.country ? ' · ' + first.country : '');
  const articles = await relatedReadings(locale, id);
  const count = places.length.toLocaleString(locale);
  const description = articles.total && places.length > 1
    ? citySummary[locale](first.city, count, names) : copy.summary(count, names);
  const eligible = cityEligible(id, locale, places, readingCities(articles.rows, locale));
  return {id, places, title, description, articles, eligible};
});

export async function generateMetadata({params, searchParams}: Props): Promise<Metadata> {
  const {locale: value, city} = await params;
  const locale = languageOf(value);
  const data = await collection(locale, city);
  const eligible = Object.keys(await searchParams).length === 0 && data?.eligible === true;
  return discoveryMetadata({
    locale, path: cityPath(city), eligible,
    title: data?.title ?? labels[locale].title, description: data?.description ?? labels[locale].unavailable,
  });
}

// Great-circle distance in metres between the listed coordinates.
function distance(a: WorldPlace, b: WorldPlace) {
  const rad = Math.PI / 180;
  const h = Math.sin((a.lat - b.lat) * rad / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((a.lng - b.lng) * rad / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function Nearby({places, locale}: {places: WorldPlace[]; locale: PublicLanguage}) {
  const copy = discoveryCopy[locale];
  // Use inventory order for the starting point. Omit isolated or co-located suggestions.
  for (const start of places) {
    const nearest = places.filter(place => place.title !== start.title)
      .map(place => ({place, metres: distance(start, place)}))
      .filter(({metres}) => metres >= 1 && metres <= 5000)
      .sort((a, b) => a.metres - b.metres);
    const seen = new Set<string>();
    const neighbors = [];
    for (const candidate of nearest) {
      const title = candidate.place.title;
      if (seen.has(title)) continue;
      seen.add(title);
      neighbors.push(candidate);
      if (neighbors.length === 3) break;
    }
    if (!neighbors.length) continue;
    return <section className={styles.nearby} aria-labelledby="nearby-title">
      <div>
        <h2 id="nearby-title">{copy.nearby(start.title)}</h2>
        <p>{copy.distance}</p>
      </div>
      <ul className={styles.cityList}>
        {neighbors.map(({place, metres}) => <li key={place.id}>
          <a href={detailPath(locale, place)}>
            <bdi>{place.title}</bdi>
            <span>{metres < 1000 ? Math.round(metres).toLocaleString(locale) + ' m'
              : (metres / 1000).toLocaleString(locale, {maximumFractionDigits: 1}) + ' km'}</span>
          </a>
        </li>)}
      </ul>
    </section>;
  }
  return null;
}

export default async function CityPage({params, searchParams}: Props) {
  const {locale: value, city} = await params;
  const locale = languageOf(value);
  const data = await collection(locale, city);
  const clean = Object.keys(await searchParams).length === 0;
  const journeyEnabled = journeyMeasurementEnabled(process.env);
  const pilotActive = travellerPilotConfigured(process.env);
  const entryAllowed = clean && data?.eligible === true &&
    process.env.KINNSO_TRIP_INTENT_LOOP_ENABLED === 'true';
  const pilotAccess = pilotActive && entryAllowed
    ? await readTravellerPilotRequestAccess(process.env)
    : undefined;
  let plan: TripIntentContext | null = null;
  if (entryAllowed && data) {
    if (pilotActive) {
      const destinationId = pilotAccess?.destinations.get(data.id);
      if (destinationId) plan = {planSource: 'city', cityId: data.id, locale, destinationId};
    } else {
      plan = {
        planSource: 'city', cityId: data.id, locale,
        destinationId: await resolveDestinationIdForCity(data.id, process.env),
      };
    }
  }
  const notes = clean && data?.eligible
    ? planningNotes(locale, locale === 'zh-tw' ? await archiveRows(locale) : [], new Set([data.id]))
    : [];
  const text = labels[locale];
  const path = cityPath(city);
  const groups = categories.map(category => ({
    category, members: data?.places.filter(place => place.category === category) ?? [],
  })).filter(group => group.members.length);
  return <PlacesFrame locale={locale} path={path} journeyMeasurementEnabled={journeyEnabled}>
    <main data-testid="city-collection">
      <div className={styles.row}>
        <a className={styles.link} href={'/' + locale + '/places'}><Icon name="back"/>{text.title}</a>
        <a className={styles.link} href={'/' + locale + '/readings'}>{discoveryCopy[locale].archive}<Icon name="next"/></a>
      </div>
      {!data ? <Unavailable locale={locale} href={'/' + locale + path}/> : <>
        <header className={styles.hero}>
          <Atlas place={data.places[0]}/>
          <div className={styles.heading}>
            <h1>{data.title}</h1>
            <p>{data.description}</p>
            <p className={styles.facts}>
              <span>{text.timezone} <bdi>{data.places[0].timezone}</bdi></span>
              <a href={'https://www.wikidata.org/wiki/' + data.id} rel="external noreferrer">
                <bdi>{data.places[0].city}</bdi> · Wikidata
              </a>
            </p>
            {plan && <TripIntentAction context={plan} label={discoveryCopy[locale].planCity(data.places[0].city)}
              className={styles.primary} measurementEnabled={journeyEnabled}/>}
          </div>
          <nav className={styles.links} aria-label={text.category}>
            {groups.map(({category, members}) => <a key={category} className={styles.link} href={'#' + category}>
              {text.categories[category]} ({members.length.toLocaleString(locale)})
            </a>)}
          </nav>
        </header>
        <Nearby places={data.places} locale={locale}/>
        {await renderPlanningNotes({
          items: notes, locale, cityPlan: plan,
          ...(pilotActive ? {pilotDestinations: pilotAccess?.destinations ?? null} : {}),
        })}
        <Related articles={data.articles} locale={locale} cityId={data.id} city={data.places[0].city}/>
        {groups.map(({category, members}) => <section key={category} aria-labelledby={category}>
          <div className={styles.summary}>
            <h2 id={category}><Stamp category={category} locale={locale}/></h2>
          </div>
          <ul className={styles.cityList}>
            {members.map(place => <li key={place.id}>
              <a href={detailPath(locale, place)}><bdi>{place.title}</bdi><Icon name="next"/></a>
            </li>)}
          </ul>
        </section>)}
        <CollectionData locale={locale} title={data.title} description={data.description} city={data.id} notes={notes}
          items={groups.flatMap(group => group.members.map(place => ({name: place.title, url: detailPath(locale, place), place})))}/>
      </>}
    </main>
  </PlacesFrame>;
}
