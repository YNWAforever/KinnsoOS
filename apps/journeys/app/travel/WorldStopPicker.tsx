'use client';

import {createContext, useContext, useEffect, useId, useRef, useState, type ReactNode} from 'react';
import {uuid} from '../../lib/api/validation';
import type {DraftContent} from '../../lib/creators/contracts';
import type {WorldPlace, WorldResult} from '../../lib/places/world-types';
import {useApp} from './ui';
import styles from './WorldStopPicker.module.css';

type Place = Pick<WorldPlace, 'id' | 'title' | 'city' | 'country' | 'sourceUrl'>;
type Page = Omit<Extract<WorldResult, {status:'ready'}>, 'items'> & {items: Place[]};

export function suggestedPlace(search: string) {
  const id = search.slice('?place='.length);
  return search.startsWith('?place=') && uuid(id) ? id.toLowerCase() : null;
}

function validPlace(item: Place) {
  return uuid(item?.id) && typeof item.title === 'string' && !!item.title.trim() &&
    !uuid(item.title.trim()) && typeof item.city === 'string' && typeof item.country === 'string' &&
    typeof item.sourceUrl === 'string' && /^https:\/\/www\.wikidata\.org\/wiki\/Q[1-9]\d*$/.test(item.sourceUrl);
}

async function readPlaces(query: string, signal: AbortSignal): Promise<Page | null> {
  try {
    const response = await fetch('/api/places?' + query, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]), cache: 'no-store',
    });
    if (!response.ok) return null;
    const data: WorldResult = await response.json();
    if (data.status !== 'ready' || !Array.isArray(data.items) || !data.items.every(validPlace) ||
        !Number.isSafeInteger(data.total) || typeof data.hasMore !== 'boolean') return null;
    return {...data, items:data.items.map(item => ({...item, id:item.id.toLowerCase()}))};
  } catch {
    return null;
  }
}

const Directory = createContext<{
  places: Map<string, Place | null | 'failed'>;
  retry: (id: string) => void;
  remember: (place: Place) => void;
} | null>(null);

// Keep labels outside the authored payload. Resolve once per editor, including both previews.
export function WorldStopDirectory({content, children}: {content?: DraftContent; children: ReactNode}) {
  const {locale} = useApp();
  const [places, setPlaces] = useState(() => new Map<string, Place | null | 'failed'>());
  const ids = content?.days.flatMap(day => day.stops.map(s => s.placeId).filter(uuid)) ?? [];
  const missing = [...new Set(ids.map(id => id.toLowerCase()).filter(id => !places.has(id)))].sort().join(',');
  useEffect(() => {
    if (!missing) return;
    const controller = new AbortController();
    const ids = missing.split(',');
    const batches = [];
    for (let i = 0; i < ids.length; i += 40) {
      const batch = ids.slice(i, i + 40);
      const query = new URLSearchParams({locale, ids:batch.join(',')});
      batches.push(readPlaces(query.toString(), controller.signal));
    }
    void Promise.all(batches).then(results => {
      if (controller.signal.aborted) return;
      setPlaces(current => {
        const next = new Map(current);
        results.forEach((page, index) => {
          const batch = ids.slice(index * 40, index * 40 + 40);
          batch.forEach(id => next.set(id, page ? null : 'failed'));
          page?.items.forEach(item => { if (batch.includes(item.id)) next.set(item.id, item); });
        });
        return next;
      });
    });
    return () => controller.abort();
  }, [locale, missing]);
  function retry(id: string) {
    setPlaces(current => {
      const key = id.toLowerCase();
      if (current.get(key) !== 'failed') return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }
  function remember(place: Place) {
    setPlaces(current => new Map(current).set(place.id, place));
  }
  return <Directory.Provider value={content ? {places, remember, retry} : null}>{children}</Directory.Provider>;
}

function PlaceName({place}: {place: Place}) {
  const location = [place.city, place.country].filter(value => value && !uuid(value.trim())).join(', ');
  return <span><strong>{place.title}</strong>{location && ' · ' + location}</span>;
}

function Source({place}: {place: Place}) {
  const {t} = useApp();
  return <a href={place.sourceUrl} target="_blank" rel="noopener noreferrer"
    aria-label={t('Wikidata source for ', '維基數據來源：') + place.title}>Wikidata ↗</a>;
}

export function WorldStopSummary({id}: {id: string}) {
  const {t} = useApp();
  const directory = useContext(Directory);
  const place = directory && uuid(id) ? directory.places.get(id.toLowerCase()) : null;
  return <span className={styles.summary} data-testid="world-stop-linked" aria-live="polite">
    {place === 'failed' ? <>{t('Linked place · details unavailable', '已連結地點 · 暫無資料')}
      <button type="button" onClick={() => directory?.retry(id)}>{t('Retry', '重試')}</button></> :
      place ? <><PlaceName place={place}/><Source place={place}/></> :
      place === null ? t('Linked place · details unavailable', '已連結地點 · 暫無資料') :
        t('Loading linked place…', '正在載入已連結地點…')}
  </span>;
}

type PickerProps = {
  placeId: string | null;
  title: string;
  suggestion?: string | null;
  disabled: boolean;
  onChange: (placeId: string | null, title?: string) => void;
};

export function WorldStopPicker({placeId, title, suggestion, disabled, onChange}: PickerProps) {
  const {t} = useApp();
  const directory = useContext(Directory);
  const [open, setOpen] = useState(!!suggestion);
  const [initial, setInitial] = useState(suggestion);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = 'world-stop-' + useId();
  function close() {
    setOpen(false);
    setInitial(null);
    trigger.current?.focus();
  }
  function choose(place: Place | null, replace = false) {
    if (disabled) return;
    if (place) directory?.remember(place);
    onChange(place?.id ?? null, place && (!title || replace) ? place.title.slice(0, 200) : undefined);
    close();
  }
  return <div className={styles.picker} data-testid="world-stop-picker">
    {placeId && <WorldStopSummary id={placeId}/>}
    <div className={styles.actions}>
      <button ref={trigger} type="button" data-testid="world-stop-toggle" aria-expanded={open}
        aria-controls={open ? panelId : undefined} disabled={disabled}
        onClick={() => open ? close() : setOpen(true)}>
        {open ? t('Close search', '關閉搜尋') : placeId ? t('Change place', '更改地點') : t('Add from Places', '從地點庫加入')}
      </button>
      {placeId && <button type="button" data-testid="world-stop-detach" disabled={disabled}
        onClick={() => choose(null)}>{t('Detach place', '解除連結')}</button>}
    </div>
    {open && <PlaceSearch panelId={panelId} initial={initial} title={title} disabled={disabled} choose={choose} close={close}/>}
  </div>;
}

function PlaceSearch({panelId, initial, title, disabled, choose, close}: {
  panelId: string; initial?: string | null; title: string; disabled: boolean;
  choose: (place: Place, replace: boolean) => void; close: () => void;
}) {
  const {locale, t, href} = useApp();
  const [query, setQuery] = useState('');
  const [id, setId] = useState(initial);
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [replaceTitle, setReplaceTitle] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{key: string; data: Page | null}>();
  const params = new URLSearchParams({locale});
  if (id) params.set('id', id);
  else {
    if (query.trim()) params.set('q', query.trim());
    params.set('page', String(page));
    params.set('limit', '12');
  }
  const key = params.toString();
  const data = result?.key === key ? result.data : undefined;
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const data = await readPlaces(key, controller.signal);
      if (!controller.signal.aborted) setResult({key, data});
    }, id ? 0 : 220);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [key, id, retry]);
  const items = data?.items.filter(item => !id || item.id === id) ?? [];
  const unavailable = data === null || (id && data && !items.length);
  function changePage(next: number) {
    setPage(next);
    search.current?.focus();
  }
  return <div id={panelId} className={styles.panel} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
  }}>
    <label>{t('Search by place or city', '搜尋地點或城市')}
      <input type="search" ref={search} autoFocus autoComplete="off" data-testid="world-stop-search" maxLength={100} value={query}
        onChange={event => { setId(null); setPage(1); setQuery(event.target.value); }}/>
    </label>
    <a href={href('places')} target="_blank" rel="noopener noreferrer">{t('Browse Places', '瀏覽地點庫')} ↗</a>
    {title && <label className={styles.replace}><input type="checkbox" checked={replaceTitle === title}
      onChange={event => setReplaceTitle(event.target.checked ? title : null)}/>
      {t('Replace my stop title with the place name', '以地點名稱取代站點名稱')}</label>}
    <div data-testid="world-stop-results">
      <span aria-live="polite">
        {data === undefined ? t('Searching…', '搜尋中…') : unavailable ? t('Places unavailable. You can still write your stop.', '暫無法載入地點，你仍可自行填寫站點。') :
          !items.length ? t('No matches. Try another name or city.', '找不到結果，請試試其他名稱或城市。') :
            id ? t('Suggested place', '建議地點') : t(`Page ${page} · ${data?.total} places`, `第 ${page} 頁 · 共 ${data?.total} 個地點`)}
      </span>
      {unavailable && <button type="button" onClick={() => {setResult(undefined); setRetry(value => value + 1);}}>{t('Retry', '重試')}</button>}
      {items.length > 0 && <ul className={styles.list}>{items.map(place =>
        <li key={place.id}>
          <button type="button" data-testid="world-stop-choose" disabled={disabled} onClick={() => choose(place, replaceTitle === title)}>
            <PlaceName place={place}/><span>{t('Use place', '選用地點')}</span>
          </button>
          <Source place={place}/>
        </li>)}</ul>}
      {!id && <div className={styles.actions}>
        {page > 1 && <button type="button" onClick={() => changePage(page - 1)}>{t('Previous', '上一頁')}</button>}
        {data?.hasMore && <button type="button" onClick={() => changePage(page + 1)}>{t('Next', '下一頁')}</button>}
      </div>}
    </div>
  </div>;
}
