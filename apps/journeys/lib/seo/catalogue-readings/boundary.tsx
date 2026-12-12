import type {ReactElement} from 'react';
import {publicLanguage} from '../public-language';
import {PublishedReadingProvider} from './PublishedText';
import {readingsFor} from './server';

export async function withPublishedReadings(locale: string, publishedData: unknown, view: ReactElement) {
  const language = publicLanguage(locale);
  if (!language) return view;
  const readings = await readingsFor(language, publishedData);
  if (!Object.keys(readings).length) return view;
  return <PublishedReadingProvider key={language} locale={language} readings={readings}>{view}</PublishedReadingProvider>;
}
