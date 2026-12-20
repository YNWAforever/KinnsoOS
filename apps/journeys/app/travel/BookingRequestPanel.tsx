'use client';
import {currentGuideJourney,guideJourneyHeaders} from '../../lib/journey-flow/client';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { uuid } from '../../lib/api/validation';
import { bookingLabels, bookingStatus, type BookingLabels } from '../../lib/seo/booking-labels.ts';
import { publicAccountLanguage, publicLanguage } from '../../lib/seo/public-language.ts';
import { readBookingDateHint, clearBookingDateHint, type BookingDateRange } from '../../lib/trips/booking-date-hint';
import { invalidateAccountViews, subscribeAccountInvalidation } from '../../lib/trips/local-drafts';
import { useWorkspaceRecovery } from './useWorkspaceRecovery';
import { useApp } from './ui';

type Range = { startsOn: string; endsOn: string };
type BookingRequest = { id: string; guideId: string; startsOn: string; endsOn: string | null; partySize: number; status: string };
type Draft = { startsOn: string; endsOn: string; partySize: number; note: string };
type Command = { guideId: string; startsOn: string; endsOn: string | null; partySize: number; message: string };

const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400000).toISOString().slice(0, 10);
const emptyDraft = (): Draft => ({ startsOn: iso(7), endsOn: '', partySize: 2, note: '' });

function restoredDraft(value: unknown): Draft | null {
  if (!value || typeof value !== 'object') return null;
  const draft = value as Partial<Draft>;
  if (typeof draft.startsOn !== 'string' || !/^(\d{4}-\d{2}-\d{2})?$/.test(draft.startsOn)
    || typeof draft.endsOn !== 'string' || !/^(\d{4}-\d{2}-\d{2})?$/.test(draft.endsOn)
    || typeof draft.partySize !== 'number' || !Number.isInteger(draft.partySize) || draft.partySize < 1 || draft.partySize > 10
    || typeof draft.note !== 'string' || draft.note.length > 1000) return null;
  return { startsOn: draft.startsOn, endsOn: draft.endsOn, partySize: draft.partySize, note: draft.note };
}

function BookingForm({ actorId, guideId, unavailable, onExpired, onSent, labels, measurementEnabled }: {
  actorId: string; guideId: string; unavailable: Range[]; onExpired: () => void; onSent: () => void; labels: BookingLabels;
  measurementEnabled: boolean;
}) {
  const [form, setForm] = useState(emptyDraft);
  const [edited, setEdited] = useState(false);
  const [pending, setPending] = useState<{ id: string; command: Command } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [hint, setHint] = useState<BookingDateRange | null>(null);
  const sending = useRef(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);

  const recovery = useWorkspaceRecovery({ actorId, scope: `booking-request:${guideId}`, authorized: true, journeyFlowEnabled: measurementEnabled,
    draft: form, pending, dirty: edited, restore: value => {
      const draft = restoredDraft(value.draft);
      if (!draft) return;
      if (value.pending) {
        const command = value.pending.command as Partial<Command> | null;
        if (!command || !uuid(value.pending.id) || command.guideId !== guideId || command.startsOn !== draft.startsOn
          || command.endsOn !== (draft.endsOn || null) || command.partySize !== draft.partySize || command.message !== draft.note) return;
        setPending({ id: value.pending.id, command: command as Command });
      }
      setForm(draft);
      setEdited(true);
    },
  });

  useEffect(() => {
    setHint(recovery.ready && !pending ? readBookingDateHint(guideId) : null);
  }, [guideId, recovery.ready, pending]);

  function edit(patch: Partial<Draft>) {
    setForm(current => ({ ...current, ...patch }));
    setEdited(true);
  }

  function applySavedTripDates() {
    if (!recovery.ready || pending || busy || sending.current) return;
    const dates = readBookingDateHint(guideId);
    if (!dates) {
      setHint(null);
      return;
    }
    edit({ startsOn: dates.startsOn, endsOn: dates.endsOn ?? '' });
    clearBookingDateHint(guideId);
    setHint(null);
    setError(current => current === labels.overlap || current === labels.invalidRequest ? '' : current);
    setMessage(labels.savedTripDatesApplied);
  }

  async function submit() {
    if (!recovery.ready || sending.current) return;
    if (!pending && unavailable.some(range => range.startsOn <= (form.endsOn || form.startsOn) && range.endsOn >= form.startsOn)) {
      setError(labels.overlap);
      return;
    }
    const action = pending ?? { id: crypto.randomUUID(), command: { guideId, startsOn: form.startsOn,
      endsOn: form.endsOn || null, partySize: form.partySize, message: form.note } };
    const selection = measurementEnabled ? currentGuideJourney(guideId) : '';
    sending.current = true;
    const own = generation.current;
    setBusy(true); setMessage(''); setError('');
    try {
      if (!pending) {
        try { await recovery.retain(action); } catch {
          if (own === generation.current) setError(labels.draftSaveFailed);
          return;
        }
        if (own !== generation.current) return;
        setPending(action);
      }
      const response = await fetch('/api/booking-requests', {
        method: 'POST', mode: 'same-origin', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-Kinnso-Intent-Actor': actorId,
          ...(measurementEnabled ? guideJourneyHeaders(guideId, action.id, !!pending, selection, measurementEnabled) : {}) },
        body: JSON.stringify({ ...action.command, requestId: action.id }),
      });
      if (own !== generation.current) return;
      if (response.status === 401) { onExpired(); return; }
      const payload = await response.json().catch(() => null);
      if (own !== generation.current) return;
      if (response.status === 201 && payload?.ok && uuid(payload.data?.id)) {
        const next = emptyDraft();
        await recovery.complete(action.id, next);
        if (own !== generation.current) return;
        clearBookingDateHint(guideId);
        setHint(null);
        setPending(null); setForm(next); setEdited(false);
        setMessage(labels.saved);
        onSent();
        return;
      }
      if (payload?.ok !== false || ![400, 403, 404, 409, 429].includes(response.status)) return;
      await recovery.release(action.id);
      if (own !== generation.current) return;
      setPending(null);
      if (response.status === 429) setError(labels.rateLimited);
      else if (response.status === 409) setError(labels.duplicate);
      else if (payload.reason === 'dates-unavailable') setError(labels.overlap);
      else if (response.status === 404 || ['creator-unavailable', 'guide-unavailable'].includes(payload.reason)) setError(labels.guideUnavailable);
      else setError(labels.invalidRequest);
    } catch {
      // Keep the saved command so the next attempt uses the same request ID and fields.
    } finally {
      sending.current = false;
      if (own === generation.current) setBusy(false);
    }
  }

  return <>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      {hint && recovery.ready && !pending && !busy && <div>
        <button type="button" className="k-btn" onClick={applySavedTripDates}>{labels.useSavedTripDates}</button>
        <p className="k-meta">{labels.savedTripDatesNote}</p>
      </div>}
      <fieldset disabled={!recovery.ready || busy || Boolean(pending)} style={{ display: 'grid', gap: '8px', maxWidth: '32rem', border: 0, padding: 0 }}>
        <label>{labels.startDate}
          <input type="date" required min={iso(0)} value={form.startsOn} onChange={event => edit({ startsOn: event.target.value })} data-testid="booking-request-start" />
        </label>
        <label>{labels.endDate}
          <input type="date" min={form.startsOn} value={form.endsOn} onChange={event => edit({ endsOn: event.target.value })} data-testid="booking-request-end" />
        </label>
        <label>{labels.partySize}
          <select value={form.partySize} onChange={event => edit({ partySize: Number(event.target.value) })} data-testid="booking-request-party">
            {Array.from({ length: 10 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
          </select>
        </label>
        <label>{labels.authorMessage}
          <textarea rows={3} maxLength={1000} value={form.note} onChange={event => edit({ note: event.target.value })} data-testid="booking-request-note" />
        </label>
      </fieldset>
      {pending
        ? <button type="button" className="k-btn primary" disabled={busy || !recovery.ready} onClick={() => void submit()}>{busy ? labels.sending : labels.retryRequest}</button>
        : <button type="submit" className="k-btn primary" disabled={busy || !recovery.ready} data-testid="booking-request-submit">{busy ? labels.sending : labels.send}</button>}
    </form>
    {message && <p role="status" data-testid="booking-request-message">{message}</p>}
    {(error || recovery.error || (pending && !busy)) && <p role="alert" data-testid="booking-request-error">{error || (pending
      ? labels.uncertain
      : labels.draftRestoreFailed)}</p>}
  </>;
}

/** A date request and the current traveller's related bookings. */
export function BookingRequestPanel({ guideId, locale = 'en', matchingHandoff = false, measurementEnabled }: {
  guideId: string; locale?: string; matchingHandoff?: boolean; measurementEnabled?: boolean;
}) {
  const app = useApp();
  const journeyEnabled = measurementEnabled ?? app?.journeyFlowEnabled ?? true;
  const pageLanguage = publicLanguage(app?.locale ?? locale);
  if (!pageLanguage) throw new Error('unsupported_public_language');
  const [accountHandoff, setAccountHandoff] = useState(false);
  useEffect(() => {
    setAccountHandoff(pageLanguage === 'ja' && readBookingDateHint(guideId) !== null);
  }, [pageLanguage, guideId]);
  const language = pageLanguage === 'ja' && accountHandoff ? publicAccountLanguage(pageLanguage) : pageLanguage;
  const labels = bookingLabels[language];
  const requestActionId = useId();
  const handoffCopy = language === 'en' ? 'Check dates and request this trip'
    : language === 'zh-HK' ? '查看日期並申請此行程' : null;
  const accountLanguage = publicAccountLanguage(language);
  const accountHref = (path: string) => app ? app.href(path) : `/${accountLanguage}/${path}`;
  const guideHref = app ? app.href(`g/${guideId}`) : `/${language}/g/${guideId}`;
  const signIn = (fragment = '') => `${accountHref('sign-in')}?next=${encodeURIComponent(guideHref + fragment)}`;
  const [items, setItems] = useState<BookingRequest[]>([]);
  const [actorId, setActorId] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [error, setError] = useState('');
  const [unavailable, setUnavailable] = useState<Range[]>([]);
  const [withdrawal, setWithdrawal] = useState('');
  const [withdrawNotice, setWithdrawNotice] = useState('');
  const actor = useRef<string | null>(null);
  const generation = useRef(0);
  const withdrawing = useRef(false);
  const expire = useCallback((broadcast = true) => {
    const previous = actor.current;
    generation.current++;
    actor.current = null;
    setActorId(null); setItems([]); setAuthRequired(true); setError('');
    setWithdrawal(''); setWithdrawNotice('');
    if (broadcast && previous) invalidateAccountViews(null, journeyEnabled);
  }, [journeyEnabled]);
  const load = useCallback(async () => {
    const own = ++generation.current;
    try {
      const response = await fetch('/api/booking-requests', { cache: 'no-store' });
      if (own !== generation.current) return;
      if (response.status === 401) { expire(); return; }
      const payload = response.ok ? await response.json().catch(() => null) : null;
      if (own !== generation.current) return;
      if (!payload?.ok || !uuid(payload.data?.actorId) || !Array.isArray(payload.data?.items)) throw new Error('unavailable');
      actor.current = payload.data.actorId;
      setActorId(payload.data.actorId);
      setItems(payload.data.items.filter((item: BookingRequest) => item.guideId === guideId));
      setAuthRequired(false); setError('');
    } catch {
      if (own === generation.current) setError(labels.loadFailed);
    }
  }, [guideId, expire, labels]);

  useEffect(() => {
    void load();
    const unsubscribe = subscribeAccountInvalidation(next => {
      if (next === actor.current && next !== null) return;
      if (next === null && actor.current === null) return;
      expire(false);
      if (next) void load();
    });
    const invalidateLoads = () => { generation.current++; };
    return () => { invalidateLoads(); unsubscribe(); };
  }, [expire, load]);
  useEffect(() => {
    let active = true;
    fetch(`/api/guides/${guideId}/unavailable`, { cache: 'no-store' })
      .then(response => response.ok ? response.json() : null)
      .then(payload => { if (active && Array.isArray(payload?.data?.ranges)) setUnavailable(payload.data.ranges); })
      .catch(() => {});
    return () => { active = false; };
  }, [guideId]);

  async function withdraw(id: string) {
    if (!actorId || withdrawing.current) return;
    const owner = actorId;
    withdrawing.current = true;
    setWithdrawal(id); setWithdrawNotice('');
    try {
      const response = await fetch(`/api/booking-requests/${id}`, { method: 'PATCH', headers: { 'X-Kinnso-Intent-Actor': owner } });
      if (actor.current !== owner) return;
      if (response.status === 401) { expire(); return; }
      setWithdrawNotice(response.ok ? labels.withdrawnNotice : labels.checkStatus);
    } catch {
      if (actor.current === owner) setWithdrawNotice(labels.checkStatus);
    } finally {
      withdrawing.current = false;
      if (actor.current === owner) { await load(); setWithdrawal(''); }
    }
  }

  return (
    <section className="k-card" aria-labelledby="booking-request-title" data-testid="booking-request-panel" lang={language}>
      <h2 id="booking-request-title" style={{ marginTop: 0 }}>{labels.heading}</h2>
      <p className="k-meta"><a href={accountHref('requests')} hrefLang={accountLanguage}>{labels.allRequests}</a></p>
      <p className="k-meta">{labels.explanation}</p>
      {matchingHandoff && handoffCopy && !error && (actorId || authRequired) &&
        <p><a className="k-btn" href={'#' + requestActionId} onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          document.getElementById(requestActionId)?.focus();
        }}>{handoffCopy}</a></p>}
      {unavailable.length > 0 && <p className="k-meta" data-testid="booking-request-unavailable">
        {labels.unavailableDates} {unavailable.map(range => `${range.startsOn}${range.endsOn !== range.startsOn ? ` – ${range.endsOn}` : ''}`).join(', ')}
      </p>}
      <div id={requestActionId} tabIndex={-1}>
        {authRequired && <p><a className="k-btn" href={signIn()} hrefLang={accountLanguage}
          onClick={event => { event.currentTarget.href = signIn(journeyEnabled ? currentGuideJourney(guideId) : ''); }}>
          {labels.signIn}
        </a></p>}
        {actorId && <BookingForm key={`${actorId}:${guideId}`} actorId={actorId} guideId={guideId} unavailable={unavailable} onExpired={expire} onSent={load} labels={labels} measurementEnabled={journeyEnabled} />}
      </div>
      {error && <p role="alert">{error} <button className="k-btn" type="button" onClick={() => void load()}>{labels.retry}</button></p>}
      {items.length > 0 && <div style={{ marginTop: '12px' }}>
        <h3>{labels.yourRequests}</h3>
        <ul>{items.map(item => <li key={item.id} data-testid="booking-request-row" data-status={item.status}>
          <strong>{item.startsOn}{item.endsOn ? ` – ${item.endsOn}` : ''}</strong> · {labels.partyCount(item.partySize)} · {bookingStatus(labels, item.status)}
          {item.status === 'requested' && <button type="button" className="k-btn" disabled={Boolean(withdrawal)} onClick={() => void withdraw(item.id)} data-testid="booking-request-withdraw">{labels.withdraw}</button>}
        </li>)}</ul>
        {withdrawNotice && <p role="status">{withdrawNotice}</p>}
      </div>}
    </section>
  );
}
