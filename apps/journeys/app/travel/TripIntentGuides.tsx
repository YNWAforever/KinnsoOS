'use client';

import {useEffect, useId, useState} from 'react';
import {uuid} from '../../lib/api/validation';
import {recordMatchedGuideOpened,recordShelf} from '../../lib/journey-flow/client';
import type {PublicLanguage} from '../../lib/seo/public-language';
import type {TripGuideMatch, TripGuideShelf} from '../../lib/seo/trip-guide-matches';
import {MAX_GUIDE_MATCH_PLACE_IDS, parseGuideMatchPlaceIds} from '../../lib/trips/match-place-ids';
import {clearBookingDateHint, writeBookingDateHint, type BookingDateRange} from '../../lib/trips/booking-date-hint';
import {useDraftNavigation} from './UnsavedDraftGuard';
import type {TripIntentMode} from './ui';
import styles from './trip-intent-guides.module.css';

type Props = {
  tripId: string;
  locale: PublicLanguage;
  presentationLocale?: 'ja';
  deviceOnly: boolean;
  savedPlaceIds?: readonly string[];
  savedTripDates?: () => BookingDateRange | null;
  cityId?: string;
  destinationId?: string | null;
  actorId?: string | null;
  tripIntentMode?: TripIntentMode;
  measurementEnabled?: boolean;
  refreshKey?: number;
};

const copy = {
  ja: {
    coverage: (count: number, total: number) => total === 1 ? '保存した場所を掲載' : `保存した${total}か所のうち${count}か所を掲載`,
    destination: '目的地の一致・立ち寄り先を確認してください', others: 'この目的地のほかのガイド',
    account: 'この旅程に合うガイド', device: 'この端末の旅程に合うガイド',
    loading: '合うガイドを読み込み中…', empty: 'この目的地に合う公開ガイドはまだありません。',
    partial: '一部のガイドを読み込めませんでした。', unavailable: '現在ガイドを利用できません。',
    retry: 'ガイドの読み込みを再試行', open: '合うガイドを開く', by: '作者',
  },
  en: {
    coverage: (count: number, total: number) => total === 1 ? 'Covers your saved place' : `Covers ${count} of your ${total} saved places`,
    destination: 'Destination match · Check its stops', others: 'Other guides for this destination',
    account: 'Guides for this trip', device: 'Guides for this device trip',
    loading: 'Loading matching guides…', empty: 'No published guides match this destination yet.',
    partial: 'Some matching guides could not be loaded.', unavailable: 'Matching guides are temporarily unavailable.',
    retry: 'Retry matching guides', open: 'Open matching guide', by: 'By',
  },
  'zh-HK': {
    coverage: (count: number, total: number) => total === 1 ? '涵蓋你已儲存的地點' : `涵蓋你已儲存的 ${total} 個地點中的 ${count} 個`,
    destination: '目的地相符 · 請核對站點', others: '此目的地的其他攻略',
    account: '此行程的攻略', device: '此裝置行程的攻略',
    loading: '正在載入相符攻略…', empty: '暫時沒有已發布的攻略符合此目的地。',
    partial: '部分相符攻略未能載入。', unavailable: '暫時未能載入相符攻略。',
    retry: '重試載入相符攻略', open: '開啟相符攻略', by: '作者',
  },
};

const unavailable: TripGuideShelf = {status: 'unavailable', items: []};

function readMatch(match: unknown, saved: ReadonlySet<string>): TripGuideMatch | null {
  if (match === undefined) return {kind: 'destination', matchedPlaceIds: []};
  if (!match || typeof match !== 'object' || !('kind' in match) || !('matchedPlaceIds' in match)) return null;
  const ids = parseGuideMatchPlaceIds(match.matchedPlaceIds);
  if (!ids) return null;
  if (match.kind === 'destination') return ids.length ? null : {kind: 'destination', matchedPlaceIds: []};
  if (match.kind !== 'saved_places' || !ids.length || ids.some(id => !saved.has(id))) return null;
  return {kind: 'saved_places', matchedPlaceIds: ids};
}

function readShelf(payload: {ok?: boolean; data?: TripGuideShelf} | null, saved: ReadonlySet<string>): TripGuideShelf {
  const data = payload?.data;
  if (payload?.ok !== true || !data) return unavailable;
  if (data.status === 'empty') return Array.isArray(data.items) && !data.items.length ? {status: 'empty', items: []} : unavailable;
  if ((data.status !== 'ready' && data.status !== 'partial') || !Array.isArray(data.items)) return unavailable;
  if (!data.items.length) return unavailable;
  const candidates = data.items.slice(0, 3);
  const items = candidates.flatMap(item => {
    if (!item || !uuid(item.id) || typeof item.title !== 'string' || typeof item.summary !== 'string' ||
        typeof item.creatorHandle !== 'string' || !item.creatorHandle.trim()) return [];
    const match = readMatch(item.match, saved);
    return match ? [{...item, match}] : [];
  });
  return {status: items.length < candidates.length ? 'partial' : data.status, items};
}

export function TripIntentGuides(props: Props) {
  const {tripId, cityId, destinationId, deviceOnly, actorId, tripIntentMode} = props;
  if (!uuid(tripId) || (!deviceOnly && !uuid(actorId)) ||
      (deviceOnly && (!uuid(destinationId) || !cityId || !/^Q[1-9]\d{0,10}$/.test(cityId)))) return null;
  const distinct = new Set(props.savedPlaceIds?.filter(uuid).map(id => id.toLowerCase()));
  const placeIds = distinct.size <= MAX_GUIDE_MATCH_PLACE_IDS ? [...distinct].sort() : [];
  const body = deviceOnly && placeIds.length ? JSON.stringify({destinationId, cityId, placeIds}) : undefined;
  const endpoint = body ? '/api/public-guides/matched' : deviceOnly
    ? '/api/public-guides/matched?destinationId=' + encodeURIComponent(destinationId!) + '&cityId=' + cityId
    : '/api/trips/' + encodeURIComponent(tripId) + '/matched-guides';
  const scope = [endpoint, tripId, actorId, cityId, destinationId, placeIds.join(','),
    deviceOnly ? 'device' : 'account', tripIntentMode ?? 'legacy'].join(':');
  return <GuideShelf key={scope} {...props} savedPlaceIds={placeIds} body={body} endpoint={endpoint} scope={scope}/>;
}

function GuideShelf({tripId, locale, presentationLocale, deviceOnly, savedTripDates, savedPlaceIds, actorId, tripIntentMode, measurementEnabled = true, refreshKey = 0, endpoint, scope, body}: Props & {
  body?: string;
  endpoint: string;
  scope: string;
}) {
  const japanese = deviceOnly && presentationLocale === 'ja';
  const labels = japanese ? copy.ja : locale === 'zh-HK' ? copy['zh-HK'] : copy.en;
  const heading = useId();
  const requestNavigation = useDraftNavigation();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{attempt: number; refreshKey: number; scope: string; shelf: TripGuideShelf | 'denied'} | null>(null);
  const saved = new Set(savedPlaceIds);

  useEffect(() => {
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) setAttempt(value => value + 1);
    };
    window.addEventListener('pageshow', resume);
    return () => window.removeEventListener('pageshow', resume);
  }, []);

  useEffect(() => {
    const request = new AbortController();
    const complete = (shelf: TripGuideShelf | 'denied') => {
      if (!request.signal.aborted) setResult({attempt, refreshKey, scope, shelf});
    };
    const omitIdentity = deviceOnly && tripIntentMode !== undefined && tripIntentMode !== 'pilot';
    void fetch(endpoint, {
      cache: 'no-store',
      mode: 'same-origin',
      credentials: omitIdentity ? 'omit' : 'same-origin',
      redirect: 'error',
      ...(body && {method: 'POST', body}),
      headers: {
        ...(body && {'Content-Type': 'application/json'}),
        ...(!omitIdentity && uuid(actorId) && {'X-Kinnso-Intent-Actor': actorId}),
      },
      signal: request.signal,
    }).then(async response => {
      if ([401, 403, 404].includes(response.status)) complete('denied');
      else complete(response.ok ? readShelf(await response.json(), saved) : unavailable);
    })
      .catch(() => complete(unavailable));
    return () => request.abort();
  }, [actorId, attempt, body, deviceOnly, endpoint, refreshKey, scope, tripIntentMode]);

  const current = result?.attempt === attempt && result.refreshKey === refreshKey && result.scope === scope
    ? result.shelf : null;
  const shelf = current === 'denied' ? null : current;
  const status = shelf?.status;
  useEffect(() => {
    if (status) recordShelf(tripId,status,measurementEnabled);
  }, [tripId,status,measurementEnabled]);

  if (current === 'denied') return null;
  const cards = (shelf?.items ?? []).map(guide => ({
    guide, count: guide.match.matchedPlaceIds.filter(id => saved.has(id)).length,
  }));
  const exact = cards.filter(card => card.guide.match.kind === 'saved_places');
  const fallback = cards.filter(card => card.guide.match.kind === 'destination');
  return <section className={styles.shelf} aria-labelledby={heading}>
    <h2 id={heading}>{deviceOnly ? labels.device : labels.account}</h2>
    <div role="status">
      {!status ? <p>{labels.loading}</p> : status !== 'ready' && <p>{labels[status]}</p>}
    </div>
    {(status === 'partial' || status === 'unavailable') &&
      <button type="button" className="k-btn" onClick={() => setAttempt(value => value + 1)}>
        {labels.retry}
      </button>}
    {renderCards(exact)}
    {!!exact.length && !!fallback.length && <h3 className={styles.subheading}>{labels.others}</h3>}
    {renderCards(fallback)}
  </section>;

  function renderCards(group: typeof cards) {
    return !!group.length && <ul className={styles.cards}>
      {group.map(({guide, count}) => {
        const href = '/' + locale + '/g/' + guide.id;
        const titleId = heading + '-' + guide.id;
        return <li key={guide.id} className={styles.card}>
          <h3 id={titleId}>{guide.title}</h3>
          <p className={styles.match}>{guide.match.kind === 'saved_places'
            ? labels.coverage(count, saved.size) : labels.destination}</p>
          <p>{labels.by + ' @' + guide.creatorHandle}</p>
          <p>{japanese ? '言語の記録なし' : locale === 'zh-HK' ? '未記錄語言' : 'Language not recorded'}</p>
          {guide.summary && <p>{guide.summary}</p>}
          <a href={href} className={styles.link} aria-label={labels.open} aria-describedby={titleId}
            data-draft-navigation="link" onClick={event => {
              if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              if (locale !== 'en' && locale !== 'zh-HK' && !japanese) return;
              event.preventDefault();
              requestNavigation(href, destination => {
                if (deviceOnly && savedTripDates) {
                  const dates = savedTripDates?.();
                  if (dates) writeBookingDateHint(guide.id, dates);
                  else clearBookingDateHint();
                }
                return destination + recordMatchedGuideOpened(tripId, guide.id, measurementEnabled);
              });
            }}>{labels.open}</a>
        </li>;
      })}
    </ul>;
  }
}
