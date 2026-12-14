'use client';

import {useId} from 'react';
import type {TripIntentContext} from '../../lib/journey-flow/contracts';
import {useApp} from '../travel/ui';

type Props = {context: TripIntentContext; label: string; onStart: () => void; onClear: () => void};

export function TripIntentContextCard({context, label, onStart, onClear}: Props) {
  const {t, ready} = useApp();
  const heading = useId();
  const start = context.planSource === 'place' ? t('Start with this place', '以這個地點開始') :
    context.planSource === 'answer' ? t('Start with this question', '以這個問題開始') :
    t('Start with this city', '以這個城市開始');

  return <section className="cs-card cs-trip-intent" aria-labelledby={heading}>
    <p>{t('Planning around', '規劃目的地')}</p>
    <h2 id={heading} lang={context.locale}>{label}</h2>
    <div className="cs-actions">
      <button type="button" className="k-btn primary" disabled={!ready} onClick={onStart}>{start}</button>
      <button type="button" className="k-btn" disabled={!ready} onClick={onClear}>{t('Change destination', '更改目的地')}</button>
    </div>
  </section>;
}
