import type {ReactNode} from 'react';
import type {WorldCategory, WorldPlace} from '../../../lib/places/world-types';
import {contentLanguage, type PublicLanguage} from '../../../lib/seo/public-language';
import {PublicEntryFrame} from '../../integration/LocalizedEntryPage';
import {PublicEntryLanguages} from '../../integration/PublicEntryLanguages';
import {TripIntentTrackingCleanup} from '../../travel/TripIntentAction';
import {labels} from './labels';
import styles from './places.module.css';

export function PlacesFrame({locale, path, children, journeyMeasurementEnabled = true}: {
  locale: PublicLanguage; path: string; children: ReactNode; journeyMeasurementEnabled?: boolean;
}) {
  return <PublicEntryFrame locale={locale}>
    <TripIntentTrackingCleanup key={path} measurementEnabled={journeyMeasurementEnabled}/>
    <div lang={contentLanguage(locale)} className={styles.places}>
      {children}
      <PublicEntryLanguages locale={locale} path="" suffix={path}/>
    </div>
  </PublicEntryFrame>;
}

const paths = {
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  back: 'M20 12H4m7-7-7 7 7 7',
  next: 'M4 12h16m-7-7 7 7-7 7',
  external: 'M14 4h6v6M20 4 10 14m-1-9H4v15h15v-5',
  pin: 'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Zm-5 0a3 3 0 1 0-6 0 3 3 0 0 0 6 0Z',
  book: 'M5 19V5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0 0 4h12v-4M9 10h6m-3-3v6',
  landmark: 'M3 21h18M6 21c4-7 5-12 5-16h2c0 4 1 9 5 16M12 5V2M9 10h6M7 15h10M10 21a2 3 0 0 1 4 0',
  museum: 'M2 9 12 3l10 6H2Zm3 3v5m5-5v5m4-5v5m5-5v5M2 20h20',
  nature: 'M2 20 11 4l9 16H2Zm6-10 3 2 3-2m2 3 2-3 4 8',
  historic: 'M4 21V11L2 9V4h4v3h4V4h4v3h4V4h4v5l-2 2v10H4Zm6 0v-5a2 2 0 1 1 4 0v5',
  culture: 'M12 3c3 4 4 7 0 11-4-4-3-7 0-11ZM2 9c6 0 10 5 10 11C6 20 2 15 2 9Zm20 0c-6 0-10 5-10 11 6 0 10-5 10-11Z',
  viewpoint: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
};

export function Icon({name}: {name: keyof typeof paths}) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]}/>
  </svg>;
}

export function Stamp({category, locale}: {category: WorldCategory; locale: PublicLanguage}) {
  return <span className={styles.stamp} data-category={category}>
    <Icon name={category}/>{labels[locale].categories[category]}
  </span>;
}

export function Location({place}: {place: WorldPlace}) {
  const names = [...new Set([place.city, place.country].filter(Boolean))];
  return names.length > 0 && <p className={styles.location}><Icon name="pin"/><bdi>{names.join(', ')}</bdi></p>;
}

export function Atlas({place}: {place?: WorldPlace}) {
  // The local outline spans -180..180 longitude and 90..-90 latitude.
  return <div className={styles.atlas} aria-hidden="true">
    {place && <span style={{left: (place.lng + 180) / 3.6 + '%', top: (90 - place.lat) / 1.8 + '%'}}/>}
  </div>;
}

export function Unavailable({locale, href, children}: {locale: PublicLanguage; href: string; children?: ReactNode}) {
  const text = labels[locale];
  return <section data-testid="places-unavailable" className={styles.notice}>
    <h2>{text.unavailable}</h2>
    <a className={styles.link} href={href}>{text.retry}</a>{children}
  </section>;
}
