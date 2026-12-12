'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { uuid } from '../../lib/api/validation';
import { subscribeAccountInvalidation } from '../../lib/trips/local-drafts';
import { formatMoneyMinor } from '../../lib/payments/format';
import { useApp } from './ui';

type BookingStatus =
  | 'requested'
  | 'accepted'
  | 'declined'
  | 'withdrawn'
  | 'completed'
  | 'awaiting_payment'
  | 'paid'
  | 'payment_expired'
  | 'refunded';

type Item = {
  id: string;
  guideId: string;
  guideTitle: string | null;
  startsOn: string;
  endsOn: string | null;
  partySize: number;
  message: string;
  status: BookingStatus;
  responseNote: string | null;
  createdAt: string;
  paymentId: string | null;
  paymentStatus: string | null;
  amountMinor: number | null;
  currency: string | null;
  deadlineAt: string | null;
};

type Upcoming = {
  id: string;
  guideTitle: string;
  startsOn: string;
  endsOn: string | null;
  partySize: number;
  daysUntil: number;
};

const waitingHours = (createdAt: string) => Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 3600000));

const LABEL: Record<BookingStatus, [string, string]> = {
  requested: ['Requested', '待回覆'],
  accepted: ['Accepted', '已接受'],
  declined: ['Declined', '已婉拒'],
  withdrawn: ['Withdrawn', '已撤回'],
  completed: ['Completed', '已完成'],
  awaiting_payment: ['Accepted — awaiting payment', '已接受 — 待旅客付款'],
  paid: ['Paid — confirmed', '已付款 — 已確認'],
  payment_expired: ['Payment window closed', '付款期限已過'],
  refunded: ['Refunded', '已退款'],
};

const PAYMENT_LABEL: Record<string, [string, string]> = {
  requires_payment: ['awaiting payment', '待付款'],
  processing: ['checkout open', '付款進行中'],
  paid: ['paid', '已付款'],
  refunded: ['refunded', '已退款'],
  expired: ['expired', '已過期'],
  failed: ['failed', '付款失敗'],
};

const tripFinished = (item: Item) => {
  const lastDay = item.endsOn ?? item.startsOn;
  return lastDay < new Date().toISOString().slice(0, 10);
};

/** Creator decisions and the status of existing bookings. */
export function CreatorBookingInbox() {
  const { t } = useApp();
  const [items, setItems] = useState<Item[] | null>(null);
  const [upcoming, setUpcoming] = useState<Upcoming[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'hidden' | 'error'>('loading');
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<'all' | Item['status']>('all');
  const [uncertain, setUncertain] = useState<{ id: string; action: 'accepted' | 'declined'; note: string } | null>(null);
  const actor = useRef<string | null>(null);
  const version = useRef(0);
  const writing = useRef(false);
  const clear = useCallback(() => {
    version.current++;
    actor.current = null;
    setState('hidden'); setItems(null); setUpcoming([]); setNotes({}); setNotice(null);
    setBusy(null); setUncertain(null); setHasMore(false); setCursor(null); setLoadingMore(false); setFilter('all');
  }, []);
  const counts = {
    all: items?.length ?? 0,
    requested: items?.filter((item) => item.status === 'requested').length ?? 0,
    accepted: items?.filter((item) => item.status === 'accepted').length ?? 0,
    declined: items?.filter((item) => item.status === 'declined').length ?? 0,
    withdrawn: items?.filter((item) => item.status === 'withdrawn').length ?? 0,
    completed: items?.filter((item) => item.status === 'completed').length ?? 0,
    awaiting_payment: items?.filter((item) => item.status === 'awaiting_payment').length ?? 0,
    paid: items?.filter((item) => item.status === 'paid').length ?? 0,
    payment_expired: items?.filter((item) => item.status === 'payment_expired').length ?? 0,
    refunded: items?.filter((item) => item.status === 'refunded').length ?? 0,
  };
  const filtered = (items ?? []).filter((item) => filter === 'all' || item.status === filter);
  const FILTERS: Array<['all' | Item['status'], string, string]> = [
    ['all', 'All', '全部'],
    ['requested', 'Pending', '待回覆'],
    ['accepted', 'Accepted', '已接受'],
    ['declined', 'Declined', '已婉拒'],
    ['withdrawn', 'Withdrawn', '已撤回'],
    ['completed', 'Completed', '已完成'],
  ];
  for (const key of ['awaiting_payment', 'paid', 'payment_expired', 'refunded'] as const) {
    if (counts[key] || filter === key) FILTERS.push([key, ...LABEL[key]]);
  }

  const load = useCallback(async () => {
    const epoch = version.current;
    try {
      const response = await fetch('/api/creator/booking-requests', { cache: 'no-store', headers: actor.current ? { 'X-Kinnso-Intent-Actor': actor.current } : {} });
      if (epoch !== version.current) return;
      if (response.status === 401 || response.status === 403) { clear(); return; }
      if (!response.ok) { setState('error'); return; }
      const payload = await response.json().catch(() => null);
      if (epoch !== version.current) return;
      if (!payload?.ok || !uuid(payload.data?.actorId) || !Array.isArray(payload.data?.items)) { setState('error'); return; }
      if (actor.current && actor.current !== payload.data.actorId) { clear(); return; }
      actor.current = payload.data.actorId;
      setItems(payload.data.items);
      setHasMore(payload.data.hasMore === true);
      setCursor(typeof payload.data.nextCursor === 'string' ? payload.data.nextCursor : null);
      setState('ready');
      setUpcoming([]);
      const ahead = await fetch('/api/creator/booking-requests/upcoming', { cache: 'no-store', headers: { 'X-Kinnso-Intent-Actor': payload.data.actorId } }).catch(() => null);
      if (epoch !== version.current || !ahead) return;
      if (ahead.status === 401 || ahead.status === 403) { clear(); return; }
      if (ahead.ok) {
        const aheadPayload = await ahead.json().catch(() => null);
        if (epoch === version.current && Array.isArray(aheadPayload?.data?.items)) setUpcoming(aheadPayload.data.items);
      }
    } catch {
      if (epoch === version.current) setState('error');
    }
  }, [clear]);

  useEffect(() => {
    void load();
    const unsubscribe = subscribeAccountInvalidation(next => {
      if (next && next === actor.current) return;
      clear();
      if (next) void load();
    });
    const invalidateLoads = () => { version.current++; };
    return () => { invalidateLoads(); unsubscribe(); };
  }, [clear, load]);

  const loadMore = async () => {
    const owner = actor.current;
    const epoch = version.current;
    if (!owner || !cursor || loadingMore || writing.current) return;
    setLoadingMore(true);
    try {
      const response = await fetch(`/api/creator/booking-requests?cursor=${encodeURIComponent(cursor ?? '')}`, { cache: 'no-store', headers: { 'X-Kinnso-Intent-Actor': owner } });
      if (epoch !== version.current) return;
      if (response.status === 401 || response.status === 403) { clear(); return; }
      const payload = response.ok ? await response.json().catch(() => null) : null;
      if (epoch !== version.current) return;
      if (!payload?.ok || !Array.isArray(payload.data?.items)) throw Error('unavailable');
      if (payload.data.actorId !== owner) { clear(); return; }
      // A pending request may move into history between page reads.
      setItems(current => {
        const rows = new Map((current ?? []).map(item => [item.id, item]));
        for (const item of payload.data.items) rows.set(item.id, item);
        return [...rows.values()];
      });
      setHasMore(payload.data.hasMore === true);
      setCursor(typeof payload.data.nextCursor === 'string' ? payload.data.nextCursor : null);
      setNotice(null);
    } catch {
      if (epoch === version.current) setNotice(t('Older requests could not be loaded.', '未能載入較早的申請。'));
    } finally {
      if (epoch === version.current) setLoadingMore(false);
    }
  };

  const respond = async (id: string, action: 'accepted' | 'declined') => {
    const owner = actor.current;
    const epoch = version.current;
    if (!owner || loadingMore || writing.current || (uncertain && uncertain.id !== id)) return;
    const retry = uncertain?.id === id ? uncertain : null;
    const command = retry ?? { id, action, note: notes[id] ?? '' };
    if (command.action !== action) return;
    writing.current = true;
    setBusy(id); setNotice(null);
    const headers = { 'X-Kinnso-Intent-Actor': owner };
    const finish = async (status: string) => {
      setUncertain(null);
      setNotes(current => { const next = { ...current }; delete next[id]; return next; });
      const accepted = action === 'accepted' && ['accepted', 'awaiting_payment', 'paid', 'completed'].includes(status);
      setNotice(accepted ? t('Request accepted.', '已接受申請。') : status === 'declined' && action === 'declined'
        ? t('Request declined.', '已婉拒申請。') : t('The request already has a different outcome. Check its status.', '申請已有其他結果。請查看最新狀態。'));
      await load();
    };
    const read = async () => {
      const response = await fetch(`/api/creator/booking-requests?id=${encodeURIComponent(id)}`, { cache: 'no-store', headers });
      if (epoch !== version.current) return null;
      if (response.status === 401 || response.status === 403) { clear(); return null; }
      if (response.status === 404) return 'missing';
      const data = response.ok ? (await response.json().catch(() => null))?.data : null;
      return epoch === version.current && data?.id === id && typeof data.status === 'string' ? data.status as string : null;
    };
    try {
      if (retry) {
        const current = await read();
        if (epoch !== version.current) return;
        if (!current) throw new Error('state-unavailable');
        if (current !== 'requested') { await finish(current); return; }
      }
      let response: Response | null = null;
      try {
        response = await fetch('/api/creator/booking-requests', {
          method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id, status: command.action, note: command.note }),
        });
      } catch { /* Reconcile below. */ }
      if (epoch !== version.current) return;
      if (response?.status === 401 || response?.status === 403) { clear(); return; }
      const payload = response?.ok ? await response.json().catch(() => null) : null;
      if (epoch !== version.current) return;
      if (payload?.ok && payload.data?.id === id && typeof payload.data.status === 'string') {
        await finish(payload.data.status); return;
      }
      if (response?.status === 400) {
        setUncertain(null);
        setNotice(t('Check your response note and try again.', '請檢查回覆備註後再試。'));
        return;
      }
      const current = await read();
      if (epoch !== version.current) return;
      if (current && current !== 'requested') { await finish(current); return; }
      throw new Error('response-uncertain');
    } catch {
      if (epoch === version.current) {
        setUncertain(command);
        setNotice(t('The response is uncertain. Check its status and retry the same response.', '回覆結果未明。請核對狀態並重試相同回覆。'));
      }
    } finally {
      writing.current = false;
      if (epoch === version.current) setBusy(null);
    }
  };

  const complete = async (id: string) => {
    const owner = actor.current;
    const epoch = version.current;
    if (!owner || loadingMore || writing.current || uncertain) return;
    writing.current = true;
    setBusy(id); setNotice(null);
    try {
      const response = await fetch('/api/creator/booking-requests', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Kinnso-Intent-Actor': owner },
        body: JSON.stringify({ id, status: 'completed' }),
      });
      if (epoch !== version.current) return;
      if (response.status === 401 || response.status === 403) { clear(); return; }
      const result = response.ok ? await response.json().catch(() => null) : null;
      if (epoch !== version.current) return;
      if (result?.ok && result.data?.id === id && result.data.status === 'completed') {
        setNotice(t('Trip marked completed.', '已標記旅程完成。'));
      } else if (response.status === 409) {
        setNotice(t('That trip cannot be completed yet.', '此旅程尚未可標記完成。'));
      } else {
        setNotice(t('The completion could not be saved.', '完成狀態未能儲存。'));
      }
      await load();
    } catch {
      if (epoch === version.current) {
        setNotice(t('Check the latest trip status before retrying.', '請先查看最新旅程狀態，再決定是否重試。'));
        await load();
      }
    } finally {
      writing.current = false;
      if (epoch === version.current) setBusy(null);
    }
  };

  if (state === 'hidden') return null;
  if (state === 'loading') return <section className="k-card" aria-busy="true"><p role="status">{t('Loading booking requests…', '正在載入預訂申請…')}</p></section>;
  if (state === 'error' || !items) {
    return (
      <section className="k-card" data-testid="creator-booking-inbox" data-state="error">
        <p role="alert">{t('Booking requests could not be loaded. Retry later.', '預訂申請暫時未能載入，請稍後重試。')}</p>
        <button type="button" className="k-btn" onClick={() => void load()}>{t('Retry', '重試')}</button>
      </section>
    );
  }

  return (
    <section className="k-card" aria-labelledby="creator-booking-title" data-testid="creator-booking-inbox" data-state="ready">
      <h2 id="creator-booking-title" style={{ marginTop: 0 }}>{t('Booking requests', '預訂申請')}</h2>
      {upcoming.length > 0 && (
        <section className="k-card" data-testid="creator-upcoming-bookings" aria-labelledby="creator-upcoming-title" style={{ marginBottom: '12px' }}>
          <h3 id="creator-upcoming-title" style={{ marginTop: 0 }}>{t('Trips starting soon', '即將出發的旅程')}</h3>
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: '8px' }}>
            {upcoming.map((trip) => (
              <li key={trip.id} data-testid="creator-upcoming-trip" data-days-until={trip.daysUntil} style={{ borderTop: '1px solid var(--k-border, #e2e8f0)', paddingTop: '8px' }}>
                <strong>{trip.guideTitle}</strong> · {trip.startsOn}{trip.endsOn ? ` – ${trip.endsOn}` : ''} · {trip.partySize} {t('people', '人')}
                <span className="k-meta" style={{ marginLeft: '6px' }}>
                  {trip.daysUntil === 0 ? t('today', '今天') : `${trip.daysUntil} ${t('days to go', '天後')}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="k-meta">{t('Review the dates and group size before replying to a traveller.', '回覆旅客前，請先核對日期及人數。')}</p>
      {notice && <p role="status" data-testid="creator-booking-notice">{notice}</p>}
      {items.length > 0 && (
        <div role="group" aria-label={t('Filter requests', '篩選申請')} style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '8px 0' }}>
          {FILTERS.map(([key, en, zh]) => (
            <button key={key} type="button" className={filter === key ? 'k-btn primary' : 'k-btn'} aria-pressed={filter === key} onClick={() => setFilter(key)} data-testid={`creator-booking-filter-${key}`}>
              {t(en, zh)} ({counts[key]})
            </button>
          ))}
        </div>
      )}
      {items.length === 0 ? (
        <p data-testid="creator-booking-empty">{t('No requests yet.', '尚未有申請。')}</p>
      ) : filtered.length === 0 ? (
        <p data-testid="creator-booking-filter-empty">{t('No requests in this view.', '此篩選下沒有申請。')}</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: '10px' }}>
          {filtered.map((item) => (
            <li key={item.id} data-testid="creator-booking-row" data-status={item.status} style={{ borderTop: '1px solid var(--k-border, #e2e8f0)', paddingTop: '10px' }}>
              <strong>{item.guideTitle || t('Guide unavailable', '攻略暫未能查看')}</strong> · {item.startsOn}{item.endsOn ? ` – ${item.endsOn}` : ''} · {item.partySize} {t('people', '人')} · {t(LABEL[item.status][0], LABEL[item.status][1])}
              {item.amountMinor != null && (
                <span className="k-meta" data-testid="creator-booking-payment" style={{ marginLeft: '6px' }}>
                  {formatMoneyMinor(item.amountMinor, item.currency ?? 'HKD')}
                  {item.paymentStatus && PAYMENT_LABEL[item.paymentStatus] ? ` · ${t(PAYMENT_LABEL[item.paymentStatus][0], PAYMENT_LABEL[item.paymentStatus][1])}` : ''}
                </span>
              )}
              {item.status === 'requested' && (
                <span
                  className="k-meta"
                  data-testid="creator-booking-waiting"
                  data-overdue={waitingHours(item.createdAt) > 72 ? 'true' : 'false'}
                  style={{ marginLeft: '6px', color: waitingHours(item.createdAt) > 72 ? '#8a1c1c' : undefined }}
                >
                  {t('waiting', '已等待')} {waitingHours(item.createdAt)}h
                </span>
              )}
              {item.message && <span className="k-meta" style={{ display: 'block', overflowWrap: 'anywhere' }}>{item.message}</span>}
              {item.responseNote && <span className="k-meta" style={{ display: 'block' }} data-testid="creator-booking-response-note">{t('Your note', '你的備註')}: {item.responseNote}</span>}
              {item.status === 'requested' && (
                <div style={{ display: 'grid', gap: '6px', marginTop: '6px' }}>
                  <label style={{ display: 'grid', gap: '4px' }}>{t('Optional note to the traveller', '給旅客的備註（可選）')}
                    <textarea maxLength={500} rows={2} value={notes[item.id] ?? ''} disabled={Boolean(busy) || uncertain?.id === item.id} onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))} data-testid="creator-booking-note" />
                  </label>
                  {uncertain?.id === item.id && <button type="button" className="k-btn" disabled={loadingMore || Boolean(busy)} onClick={() => void respond(item.id, uncertain.action)}>{t('Check and retry response', '核對並重試回覆')}</button>}
                  <button type="button" className="k-btn primary" disabled={loadingMore || Boolean(busy || uncertain)} onClick={() => void respond(item.id, 'accepted')} data-testid="creator-booking-accept">
                    {busy === item.id ? t('Saving…', '儲存中…') : t('Accept', '接受')}
                  </button>
                  <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="button" className="k-btn" disabled={loadingMore || Boolean(busy || uncertain)} onClick={() => void respond(item.id, 'declined')} data-testid="creator-booking-decline">
                    {t('Decline', '婉拒')}
                  </button>
                  </div>
                </div>
              )}
              {(item.status === 'accepted' || item.status === 'paid') && tripFinished(item) && (
                <div style={{ marginTop: '6px' }}>
                  <button type="button" className="k-btn" disabled={loadingMore || Boolean(busy || uncertain)} onClick={() => void complete(item.id)} data-testid="creator-booking-complete">
                    {busy === item.id ? t('Saving…', '儲存中…') : t('Mark trip completed', '標記旅程完成')}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {hasMore && (
        <button type="button" className="k-btn" disabled={loadingMore || Boolean(busy)} onClick={() => void loadMore()} data-testid="creator-booking-load-more" style={{ marginTop: '10px' }}>
          {loadingMore ? t('Loading…', '載入中…') : t('Load older requests', '載入更早的申請')}
        </button>
      )}
    </section>
  );
}
