import type {ReactElement} from 'react';
import {publicLanguage} from '../public-language';
import {PublishedReadingProvider} from './PublishedText';
import {readingsFor} from './server';
import {guideHasTranslatedText} from './shared';
import type {PublicGuide} from '../public-guide';

export async function withGuideReadings(locale: string, guide: PublicGuide, view: ReactElement) {
  return withPublishedReadings(locale, guide, view, guide);
}

export async function withPublishedReadings(locale: string, publishedData: unknown, view: ReactElement, guide?: PublicGuide) {
  const language = publicLanguage(locale);
  if (!language) return view;
  const readings = await readingsFor(language, publishedData);
  if (!Object.keys(readings).length) return view;
  return <PublishedReadingProvider key={language} locale={language} readings={readings}
    translatedContent={!guide || guideHasTranslatedText(guide, readings)}>{view}</PublishedReadingProvider>;
}
