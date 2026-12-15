'use client';

import {useEffect, useId, useState} from 'react';
import {uuid} from '../../lib/api/validation';
import {recordMatchedGuideOpened,recordShelf} from '../../lib/journey-flow/client';
import type {PublicLanguage} from '../../lib/seo/public-language';
import type {TripGuideShelf} from '../../lib/seo/trip-guide-matches';
import {useDraftNavigation} from './UnsavedDraftGuard';
import styles from './trip-intent-guides.module.css';

type Props = {
  tripId: string;
  locale: PublicLanguage;
  deviceOnly: boolean;
  cityId?: string;
  destinationId?: string | null;
  actorId?: string | null;
  measurementEnabled?: boolean;
};

const copy = {
  en: {
    account: 'Guides for this trip', device: 'Guides for this device trip',
    loading: 'Loading matching guides…', empty: 'No published guides match this destination yet.',
    partial: 'Some matching guides could not be loaded.', unavailable: 'Matching guides are temporarily unavailable.',
    retry: 'Retry matching guides', open: 'Open matching guide', by: 'By',
  },
  'zh-HK': {
    account: '此行程的攻略', device: '此裝置行程的攻略',
    loading: '正在載入相符攻略…', empty: '暫時沒有已發布的攻略符合此目的地。',
    partial: '部分相符攻略未能載入。', unavailable: '暫時未能載入相符攻略。',
    retry: '重試載入相符攻略', open: '開啟相符攻略', by: '作者',
  },
};

const unavailable: TripGuideShelf = {status: 'unavailable', items: []};

function readShelf(payload: {ok?: boolean; data?: TripGuideShelf} | null): TripGuideShelf {
  const data = payload?.data;
  if (payload?.ok !== true || !data) return unavailable;
  if (data.status === 'empty') return Array.isArray(data.items) && !data.items.length ? {status: 'empty', items: []} : unavailable;
  if ((data.status !== 'ready' && data.status !== 'partial') || !Array.isArray(data.items)) return unavailable;
  if (!data.items.length) return unavailable;
  const candidates = data.items.slice(0, 3);
  const items = candidates.filter(item => item && uuid(item.id) && typeof item.title === 'string' &&
    typeof item.summary === 'string' && typeof item.creatorHandle === 'string' && item.creatorHandle.trim());
  return {status: items.length < candidates.length ? 'partial' : data.status, items};
}

export function TripIntentGuides(props: Props) {
  const {tripId, cityId, destinationId, deviceOnly, actorId} = props;
  if (!uuid(tripId) || (!deviceOnly && !uuid(actorId)) ||
      (deviceOnly && (!uuid(destinationId) || !cityId || !/^Q[1-9]\d{0,10}$/.test(cityId)))) return null;
  const endpoint = deviceOnly
    ? '/api/public-guides/matched?destinationId=' + encodeURIComponent(destinationId!) + '&cityId=' + cityId
    : '/api/trips/' + encodeURIComponent(tripId) + '/matched-guides';
  return <GuideShelf key={endpoint + ':' + (actorId ?? '') + ':' + (destinationId ?? '')} {...props} endpoint={endpoint}/>;
}

function GuideShelf({tripId, locale, deviceOnly, actorId, measurementEnabled = true, endpoint}: Props & {endpoint: string}) {
  const labels = locale === 'zh-HK' ? copy['zh-HK'] : copy.en;
  const heading = useId();
  const requestNavigation = useDraftNavigation();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{attempt: number; shelf: TripGuideShelf} | null>(null);

  useEffect(() => {
    const request = new AbortController();
    const complete = (shelf: TripGuideShelf) => {
      if (!request.signal.aborted) setResult({attempt, shelf});
    };
    void fetch(endpoint, {
      cache: 'no-store',
      mode: 'same-origin',
      credentials: 'same-origin',
      redirect: 'error',
      headers: !deviceOnly && actorId ? {'X-Kinnso-Intent-Actor': actorId} : undefined,
      signal: request.signal,
    }).then(async response => complete(response.ok ? readShelf(await response.json()) : unavailable))
      .catch(() => complete(unavailable));
    return () => request.abort();
  }, [actorId, attempt, deviceOnly, endpoint]);

  const shelf = result?.shelf;
  const status = shelf?.status ?? 'loading';
  const loading = result?.attempt !== attempt;
  useEffect(() => {
    if (!loading) recordShelf(tripId,status,measurementEnabled);
  }, [loading,tripId,status,measurementEnabled]);

  return <section className={styles.shelf} aria-labelledby={heading}>
    <h2 id={heading}>{deviceOnly ? labels.device : labels.account}</h2>
    <div role="status">
      {loading ? <p>{labels.loading}</p> : status !== 'ready' && <p>{labels[status]}</p>}
    </div>
    {(status === 'partial' || status === 'unavailable') &&
      <button type="button" className="k-btn" disabled={loading} onClick={() => setAttempt(value => value + 1)}>
        {labels.retry}
      </button>}
    {!!shelf?.items.length && <ul className={styles.cards}>
      {shelf.items.map(guide => {
        const href = '/' + locale + '/g/' + guide.id;
        const titleId = heading + '-' + guide.id;
        return <li key={guide.id} className={styles.card}>
          <h3 id={titleId}>{guide.title}</h3>
          <p>{labels.by + ' @' + guide.creatorHandle}</p>
          <p>{locale === 'zh-HK' ? '未記錄語言' : 'Language not recorded'}</p>
          {guide.summary && <p>{guide.summary}</p>}
          <a href={href} className={styles.link} aria-label={labels.open} aria-describedby={titleId}
            data-draft-navigation="link" onClick={event => {
              if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              if (locale !== 'en' && locale !== 'zh-HK') return;
              event.preventDefault();
              requestNavigation(href, destination => destination + recordMatchedGuideOpened(tripId, guide.id, measurementEnabled));
            }}>{labels.open}</a>
        </li>;
      })}
    </ul>}
  </section>;
}
