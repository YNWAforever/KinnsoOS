import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {cache} from 'react';
import {readWorldPlace} from '../../../../lib/places/world';
import type {WorldPlace} from '../../../../lib/places/world-types';
import type {TripIntentContext} from '../../../../lib/journey-flow/contracts';
import {journeyMeasurementEnabled} from '../../../../lib/journey-flow/consent';
import {isReviewedTravellerPilotPlace} from '../../../../lib/pilot/traveller-access';
import {
  readTravellerPilotRequestAccess, travellerTripIntentMode,
} from '../../../../lib/pilot/traveller-request';
import {resolveDestinationIdForCity} from '../../../../lib/seo/public-destinations';
import {TripIntentAction} from '../../../travel/TripIntentAction';
import {migrationRobots} from '../../../../lib/seo/migration-policy';
import {publicAccountLanguage, type PublicLanguage} from '../../../../lib/seo/public-language';
import {labels} from '../labels';
import {archiveRows, cityPath, Related, relatedReadings} from '../discovery';
import {renderArticleRoutes} from '../ArticleRoutes';
import {discoveryCopy} from '../discovery-copy';
import {browseQuery, languageOf, placesPath, type SearchParams} from '../query';
import {Atlas, Icon, Location, PlacesFrame, Stamp, Unavailable} from '../presentation';
import styles from '../places.module.css';

type Props = {params: Promise<{locale: string; slug: string}>; searchParams: Promise<SearchParams>};

const lookup = cache(async (slug: string, locale: PublicLanguage) => {
  const place = await readWorldPlace(slug, locale, process.env).catch(() => undefined);
  if (place === null) notFound();
  return place;
});

export async function generateMetadata({params}: Props): Promise<Metadata> {
  const {locale, slug} = await params;
  const language = languageOf(locale);
  const place = await lookup(slug, language);
  const text = labels[language];
  return {title: place ? place.title + ' | ' + text.title : text.title, description: text.intro, robots: migrationRobots()};
}

const visitNote: Record<PublicLanguage, string> = {
  en: 'Check current access and opening hours with the venue before you visit.',
  'zh-HK': '出發前，請向場地確認最新開放時間和入場安排。',
  'zh-tw': '出發前，請向景點確認最新開放時間和入場規定。',
  'zh-cn': '出发前，请向景点确认最新开放时间和入场规定。',
  ja: 'お出かけ前に、開館時間や入場条件を公式情報でご確認ください。',
  ko: '방문 전 공식 안내에서 운영 시간과 입장 조건을 확인하세요.',
  th: 'ก่อนเดินทาง โปรดตรวจสอบเวลาเปิดและเงื่อนไขการเข้าชมกับสถานที่โดยตรง',
};

function Place({place, locale, plan, measurementEnabled}: {
  place: WorldPlace; locale: PublicLanguage; plan: TripIntentContext | null; measurementEnabled: boolean;
}) {
  const text = labels[locale];
  const coordinates = place.lat + ',' + place.lng;
  const map = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(coordinates);
  const account = publicAccountLanguage(locale);
  const source = /^https:\/\/www\.wikidata\.org\/wiki\/Q[1-9]\d*$/.test(place.sourceUrl) ? place.sourceUrl : undefined;
  return <article className={styles.detail}>
    <div className={styles.identity}>
      <Stamp locale={locale} category={place.category}/>
      <h1><bdi>{place.title}</bdi></h1>
      {place.originalName && place.originalName !== place.title && <p><bdi>{place.originalName}</bdi></p>}
      <Location place={place}/>
      {place.cityId && <a className={styles.link} href={'/' + locale + cityPath(place.cityId)}>
        {discoveryCopy[locale].collection(place.city)}<Icon name="next"/>
      </a>}
      <div className={styles.action}>
        {plan && <TripIntentAction context={plan} label={discoveryCopy[locale].planPlace} className={styles.primary}
          measurementEnabled={measurementEnabled}/>}
        <a className={plan ? styles.link : styles.primary} data-testid="place-guide" aria-describedby="guide-account"
          href={`/${account}/studio/guides/new?place=${encodeURIComponent(place.id)}`}>
          <Icon name="book"/>{text.guide}
        </a>
        <p id="guide-account">{text.account}</p>
      </div>
    </div>
    <div className={styles.facts}>
      <Atlas place={place}/>
      <dl>
        <div><dt>{text.region}</dt><dd>{text.regions[place.region]}</dd></div>
        <div><dt>{text.coordinates}</dt><dd dir="ltr">{place.lat}, {place.lng}</dd></div>
        {place.timezone && <div><dt>{text.timezone}</dt><dd>{place.timezone}</dd></div>}
        {source && <div><dt>{text.source}</dt><dd>
          <a data-testid="place-source" className={styles.link} href={source} rel="noreferrer">Wikidata (CC0)<Icon name="external"/></a>
        </dd></div>}
      </dl>
      <p>{visitNote[locale]}</p>
      <a className={styles.mapLink} data-testid="place-map" href={map} rel="noreferrer">
        <Icon name="pin"/>{text.map}<Icon name="external"/>
      </a>
    </div>
  </article>;
}

export default async function PlacePage({params, searchParams}: Props) {
  const {locale: value, slug} = await params;
  const locale = languageOf(value);
  const fields = await searchParams;
  const query = browseQuery(locale, fields) ?? {locale};
  const path = placesPath(query, slug);
  const place = await lookup(slug, locale);
  const measurementEnabled = journeyMeasurementEnabled(process.env);
  const mode = travellerTripIntentMode(process.env);
  let plan: TripIntentContext | null = null;
  if (mode !== 'closed' && place?.cityId && Object.keys(fields).length === 0 &&
      process.env.KINNSO_TRIP_INTENT_LOOP_ENABLED === 'true') {
    const selection: TripIntentContext = {
      planSource: 'place', cityId: place.cityId, placeId: place.slug.toUpperCase(), locale, destinationId: null,
    };
    if (mode === 'pilot') {
      const access = await readTravellerPilotRequestAccess(process.env);
      const destinationId = access?.destinations.get(place.cityId);
      if (access && destinationId) {
        const candidate = {...selection, destinationId};
        if (await isReviewedTravellerPilotPlace(access.client, process.env, candidate)) plan = candidate;
      }
    } else {
      plan = {...selection, destinationId: await resolveDestinationIdForCity(place.cityId, process.env)};
    }
  }
  return <PlacesFrame locale={locale} path={path} journeyMeasurementEnabled={measurementEnabled}>
    <main data-testid="place-detail">
      <a className={styles.link} href={'/' + locale + placesPath(query)}><Icon name="back"/>{labels[locale].back}</a>
      {place ? <Place place={place} locale={locale} plan={plan} measurementEnabled={measurementEnabled}/> : <Unavailable locale={locale} href={'/' + locale + path}/>}
      {place && await renderArticleRoutes({locale, articles: await archiveRows(locale), placeId: place.id})}
      {place?.cityId && <Related articles={await relatedReadings(locale, place.cityId)} locale={locale} cityId={place.cityId} city={place.city}/>}
    </main>
  </PlacesFrame>;
}
