'use client';

import { usePublishedReadingState } from './catalogue-readings/PublishedText';
import { publicLabels } from './public-labels.ts';

export function GuideReadingNotice({ locale }: { locale: string }) {
  const { translated } = usePublishedReadingState();
  const labels = publicLabels(locale);
  if (!labels) throw new Error('unsupported_public_language');
  return <p className="k-muted" lang={locale} role="status">
    {translated ? labels.guides.readingTranslation : labels.guides.publishedOriginal}
  </p>;
}
