'use client';

import {useEffect, useId, useRef, useState} from 'react';
import {uuid} from '../../../lib/api/validation';
import type {ProposalPlaceChoice} from '../../../lib/agent-connect/proposal-review';
import {tripScheduleIssue} from '../../../lib/trips/input-validation';
import {translate, type Locale} from './preview';
import styles from './connect.module.css';

type ActivePlace = {
  id: string;
  title: string;
  city: string;
  country: string;
  cityId: string;
  timezone?: string;
  destinationId?: string;
};

type Mode = 'idle' | 'searching' | 'ready' | 'empty' | 'unavailable' | 'confirming' | 'confirmFailed';

type Props = {
  locale: Locale;
  stopIndex: number;
  stopName: string;
  association?: ProposalPlaceChoice;
  revision: number;
  disabled?: boolean;
  onAssociation: (stopIndex: number, choice: ProposalPlaceChoice | null) => void;
  onConfirmingChange?: (stopIndex: number, confirming: boolean) => void;
};

function validPlace(value: unknown): value is ActivePlace {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const place = value as Record<string, unknown>;
  return uuid(place.id) &&
    typeof place.title === 'string' && !!place.title.trim() &&
    typeof place.city === 'string' && !!place.city.trim() &&
    typeof place.country === 'string' && !!place.country.trim() &&
    typeof place.cityId === 'string' && !!place.cityId.trim() &&
    (place.destinationId === undefined || uuid(place.destinationId));
}

async function readPlaces(url: string, signal: AbortSignal): Promise<ActivePlace[] | null> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, {once: true});
  const timer = setTimeout(abort, 8000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'error',
      mode: 'same-origin',
    });
    if (!response.ok) return null;
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const page = data as Record<string, unknown>;
    if (page.status !== 'ready' || !Array.isArray(page.items) ||
        !Number.isSafeInteger(page.page) || !Number.isSafeInteger(page.total) ||
        typeof page.hasMore !== 'boolean') return null;
    const places: ActivePlace[] = [];
    for (const item of page.items) {
      if (!validPlace(item)) return null;
      places.push({
        id: item.id.toLowerCase(),
        title: item.title,
        city: item.city,
        country: item.country,
        cityId: item.cityId,
        ...(typeof item.timezone === 'string' && tripScheduleIssue(item.timezone, null) === null
          ? {timezone: item.timezone}
          : {}),
        ...(typeof item.destinationId === 'string' ? {destinationId: item.destinationId.toLowerCase()} : {}),
      });
    }
    return places;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export function PlaceChoice({
  locale,
  stopIndex,
  stopName,
  association,
  revision,
  disabled = false,
  onAssociation,
  onConfirmingChange,
}: Props) {
  const t = translate(locale);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<ActivePlace[]>([]);
  const [lastQuery, setLastQuery] = useState('');
  const [mode, setMode] = useState<Mode>('idle');
  const generation = useRef(0);
  const requestAbort = useRef<AbortController | null>(null);
  const confirming = useRef<object | null>(null);
  const previousRevision = useRef(revision);
  const controlId = useId();
  const searchId = controlId + '-place-search';
  const statusId = controlId + '-place-status';
  const busy = mode === 'searching' || mode === 'confirming';

  useEffect(() => {
    if (previousRevision.current !== revision) {
      previousRevision.current = revision;
      confirming.current = null;
      setCandidates([]);
      setQuery('');
      setLastQuery('');
      setMode('idle');
    }
    return () => {
      requestAbort.current?.abort();
    };
  }, [revision]);

  function beginRequest() {
    requestAbort.current?.abort();
    const controller = new AbortController();
    requestAbort.current = controller;
    return {controller, version: ++generation.current};
  }

  function finishRequest(controller: AbortController) {
    if (requestAbort.current === controller) requestAbort.current = null;
  }

  function beginConfirming() {
    const token = {};
    confirming.current = token;
    onConfirmingChange?.(stopIndex, true);
    return token;
  }

  function endConfirming(token: object) {
    if (confirming.current !== token) return;
    confirming.current = null;
    onConfirmingChange?.(stopIndex, false);
  }

  function cancelConfirming() {
    if (!confirming.current) return;
    confirming.current = null;
    onConfirmingChange?.(stopIndex, false);
  }

  async function search(value: string) {
    const q = value.trim();
    if (disabled || !q) return;
    const {controller, version} = beginRequest();
    setLastQuery(q);
    setCandidates([]);
    setMode('searching');
    const params = new URLSearchParams({locale, q, page: '1', limit: '12'});
    const places = await readPlaces('/api/places?' + params.toString(), controller.signal);
    if (version !== generation.current || controller.signal.aborted) return;
    finishRequest(controller);
    if (places === null) {
      setMode('unavailable');
      return;
    }
    setCandidates(places);
    setMode(places.length ? 'ready' : 'empty');
  }

  async function choose(place: ActivePlace) {
    if (disabled || busy) return;
    const {controller, version} = beginRequest();
    const confirmation = beginConfirming();
    setMode('confirming');
    try {
      const params = new URLSearchParams({locale, id: place.id});
      const confirmed = await readPlaces('/api/places?' + params.toString(), controller.signal);
      if (version !== generation.current || controller.signal.aborted) return;
      finishRequest(controller);
      if (!confirmed || confirmed.length !== 1 || confirmed[0].id !== place.id) {
        setMode('confirmFailed');
        return;
      }
      const placeChoice = confirmed[0];
      setCandidates([]);
      setQuery('');
      setLastQuery('');
      setMode('idle');
      onAssociation(stopIndex, {
        stopIndex,
        placeId: placeChoice.id,
        title: placeChoice.title,
        city: placeChoice.city,
        country: placeChoice.country,
        cityId: placeChoice.cityId,
        ...(placeChoice.timezone ? {timezone: placeChoice.timezone} : {}),
        ...(placeChoice.destinationId ? {destinationId: placeChoice.destinationId} : {}),
      });
    } finally {
      endConfirming(confirmation);
    }
  }

  function changeQuery(value: string) {
    cancelConfirming();
    generation.current++;
    requestAbort.current?.abort();
    requestAbort.current = null;
    setQuery(value);
    setCandidates([]);
    setMode('idle');
  }

  const status = mode === 'searching' ? t('Searching Places…', '正在搜尋地點…') :
    mode === 'confirming' ? t('Confirming that active Place…', '正在確認該有效地點…') :
    mode === 'ready' ? t('Choose a returned Place to confirm it.', '請選擇搜尋結果中的地點以確認。') :
    mode === 'empty' ? t('No matching Places. You can continue with this stop unlinked.',
      '找不到地點。你仍可讓此站保持未連結。') :
    mode === 'unavailable' ? t('Places unavailable. Retry or continue with this stop unlinked.',
      '暫無法載入地點。你可重試，或讓此站保持未連結。') :
    mode === 'confirmFailed' ? t('Could not confirm that active Place. No change was made.',
      '未能確認該有效地點，未作任何更改。') : '';
  const failed = mode === 'unavailable' || mode === 'confirmFailed';

  return <div className={styles.placeChoice} data-testid={'place-choice-' + stopIndex}>
    <div className={styles.placeHeading}>
      <strong>{t('Kinnso Place','Kinnso 地點')}</strong>
      <span>{association ? t('Linked','已連結') : t('Not linked','未連結')}</span>
    </div>
    {association && <div className={styles.placeLinked} data-testid={'place-linked-' + stopIndex}>
      <strong><bdi dir="auto">{association.title}</bdi></strong>
      <span><bdi dir="auto">{association.city}</bdi> · <bdi dir="auto">{association.country}</bdi></span>
      <button type="button" className={styles.link} data-testid={'place-remove-' + stopIndex}
        disabled={disabled} onClick={() => onAssociation(stopIndex, null)}>
        {t('Remove association','移除連結')}
      </button>
    </div>}
    <form className={styles.placeSearch} data-testid={'place-search-form-' + stopIndex}
      onSubmit={event => {
        event.preventDefault();
        return search(query);
      }}>
      <label htmlFor={searchId}>{t('Search a public Place','搜尋公開地點')}</label>
      <input id={searchId} data-testid={'place-search-' + stopIndex} type="search"
        value={query} maxLength={120} autoComplete="off" disabled={disabled}
        aria-describedby={status ? statusId : undefined}
        onChange={event => changeQuery(event.target.value)}/>
      <div className={styles.row}>
        <button className={styles.secondary} type="submit" data-testid={'place-submit-' + stopIndex}
          disabled={disabled || busy || !query.trim()}>
          {t('Search Places','搜尋地點')}
        </button>
        <button className={styles.link} type="button" data-testid={'place-use-stop-' + stopIndex}
          disabled={disabled || busy}
          onClick={() => {
            setQuery(stopName);
            return search(stopName);
          }}>
          {t('Use stop name','使用站名')}
        </button>
      </div>
    </form>
    {status && <div id={statusId} className={styles.placeStatus} role={failed ? 'alert' : 'status'} aria-live="polite">
      <span>{status}</span>
      {mode === 'unavailable' && lastQuery && <button type="button" className={styles.link}
        data-testid={'place-retry-' + stopIndex} disabled={disabled} onClick={() => search(lastQuery)}>
        {t('Retry','重試')}
      </button>}
    </div>}
    {!!candidates.length && <ul className={styles.placeResults}>
      {candidates.map(place => <li key={place.id}>
        <button type="button" className={styles.placeCandidate}
          data-testid={'place-candidate-' + place.id} data-place-id={place.id}
          disabled={disabled || busy} onClick={() => choose(place)}>
          <strong><bdi dir="auto">{place.title}</bdi></strong>
          <span><bdi dir="auto">{place.city}</bdi> · <bdi dir="auto">{place.country}</bdi></span>
        </button>
      </li>)}
    </ul>}
  </div>;
}
