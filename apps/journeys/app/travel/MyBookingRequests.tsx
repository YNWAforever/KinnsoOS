'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { uuid } from '../../lib/api/validation';
import { subscribeAccountInvalidation } from '../../lib/trips/local-drafts';
import { request } from '../../lib/trips/repository';
import { ExperienceHistory } from './ExperienceHistory';
import { formatMoneyMinor, formatPaymentDeadline } from '../../lib/payments/format';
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
  creatorName: string | null;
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
  paymentsEnabled: boolean;
};

const LABEL: Record<BookingStatus, [string, string]> = {
  requested: ['Waiting for the creator', '等待創作者回覆'],
  accepted: ['Accepted — arrange details', '已接受 — 請安排細節'],
  declined: ['Declined', '已婉拒'],
  withdrawn: ['Withdrawn', '已撤回'],
  completed: ['Completed', '已完成'],
  awaiting_payment: ['Accepted — payment due', '已接受 — 待付款'],
  paid: ['Paid — confirmed', '已付款 — 已確認'],
  payment_expired: ['Payment window closed', '付款期限已過'],
  refunded: ['Refunded', '已退款'],
};

type Upcoming = {
  id: string;
  guideTitle: string;
  startsOn: string;
  endsOn: string | null;
  partySize: number;
  daysUntil: number;
};

/** One place to track every date request a traveller has made. */
export function MyBookingRequests({ actorId }: { actorId?: string | null } = {}) {
  const { t, href, locale } = useApp();
  const [items, setItems] = useState<Item[] | null>(null);
  const [upcoming, setUpcoming] = useState<Upcoming[]>([]);
  const owner = useRef<string | null>(actorId ?? null);
  const version = useRef(0);
  const [account, setAccount] = useState<string | null>(actorId ?? null);
  const [authRequired, setAuthRequired] = useState(actorId === null);
  const [checkoutReturn, setCheckoutReturn] = useState(false);
  const [historyAnchor, setHistoryAnchor] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'active' | 'history'>('all');
  const active = (items ?? []).filter((item) => item.status === 'requested' || item.status === 'awaiting_payment');
  const history = (items ?? []).filter((item) => item.status !== 'requested' && item.status !== 'awaiting_payment');
  const filtered = filter === 'all' ? (items ?? []) : filter === 'active' ? active : history;
  const FILTERS: Array<['all' | 'active' | 'history', string, string, number]> = [
    ['all', 'All', '全部', items?.length ?? 0],
    ['active', 'Needs attention', '需要處理', active.length],
    ['history', 'Decided', '已有結果', history.length],
  ];

  const expire = useCallback(() => {
    version.current++;
    owner.current = null;
    setAccount(null); setAuthRequired(true); setItems(null); setUpcoming([]);
    setNotice(null); setFilter('all'); setBusy(null); setCursor(null); setHasMore(false); setLoadingMore(false);
    setCheckoutReturn(false);
  }, []);

  const olderError = t('Older requests could not be loaded. Try again.', '未能載入較早的申請，請再試。');
  const load = useCallback(async (after?: string) => {
    const epoch = ++version.current;
    if (after) setLoadingMore(true);
    else { setState('loading'); setUpcoming([]); }
    const url = '/api/booking-requests' + (after ? '?cursor=' + encodeURIComponent(after) : '');
    const result = await request<{ actorId: string; items: Item[]; hasMore: boolean; nextCursor: string | null }>(
      url, 'GET', undefined, undefined, owner.current ?? undefined,
    );
    if (epoch !== version.current) return;
    setLoadingMore(false);
    if (!result.ok && (result.code === 'AUTH_REQUIRED' || result.code === 'FORBIDDEN')) { expire(); return; }
    if (!result.ok || !uuid(result.data?.actorId) || !Array.isArray(result.data.items)) {
      if (after) setNotice(olderError);
      else setState('error');
      return;
    }
    const data = result.data;
    if (owner.current && owner.current !== data.actorId) { expire(); return; }
    owner.current = data.actorId;
    setAccount(data.actorId); setAuthRequired(false);
    setItems(current => after ? [...(current ?? []), ...data.items] : data.items);
    setHasMore(data.hasMore === true); setCursor(data.nextCursor);
    setState('ready');
    if (after) { setNotice(null); return; }
    const ahead = await request<{ items: Upcoming[] }>('/api/booking-requests/upcoming', 'GET', undefined, undefined, data.actorId);
    if (epoch !== version.current) return;
    if (!ahead.ok && (ahead.code === 'AUTH_REQUIRED' || ahead.code === 'FORBIDDEN')) { expire(); return; }
    if (ahead.ok && Array.isArray(ahead.data?.items)) setUpcoming(ahead.data.items);
  }, [expire, olderError]);

  useEffect(() => {
    if (actorId === null) return;
    void load();
    const unsubscribe = subscribeAccountInvalidation(next => {
      if (next && next === owner.current) return;
      expire();
      if (uuid(next)) { owner.current = next; void load(); }
    });
    const invalidateLoads = () => { version.current++; };
    return () => { invalidateLoads(); unsubscribe(); };
  }, [actorId, expire, load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // A checkout return can precede a webhook and identifies no particular request.
    setCheckoutReturn(params.get('paid') === '1' || params.has('pay_error') || params.has('pay_cancelled'));
    const readAnchor = () => setHistoryAnchor(window.location.hash === '#experiences');
    readAnchor();
    window.addEventListener('hashchange', readAnchor);
    return () => window.removeEventListener('hashchange', readAnchor);
  }, []);

  const followedAnchor = useRef(false);
  useEffect(() => {
    if (!followedAnchor.current && historyAnchor && account && state === 'ready') {
      document.getElementById('experiences')?.scrollIntoView();
      followedAnchor.current = true;
    }
  }, [historyAnchor, account, state]);

  const withdraw = async (id: string) => {
    const actor = owner.current;
    if (!actor || busy || loadingMore) return;
    const epoch = version.current;
    setBusy(id); setNotice(null);
    const result = await request<{ id: string; status: string }>(`/api/booking-requests/${id}`, 'PATCH', undefined, undefined, actor);
    if (epoch !== version.current) return;
    setBusy(null);
    if (!result.ok && (result.code === 'AUTH_REQUIRED' || result.code === 'FORBIDDEN')) { expire(); return; }
    setNotice(result.ok && result.data?.id === id && result.data.status === 'withdrawn'
      ? t('Request withdrawn.', '申請已撤回。')
      : t('Check the latest request status before trying again.', '請先查看申請的最新狀態，再決定是否重試。'));
    await load();
  };

  const pay = async (item: Item) => {
    const actor = owner.current;
    if (!actor || busy || loadingMore || !item.paymentsEnabled || item.status !== 'awaiting_payment') return;
    const epoch = version.current;
    setBusy(item.id); setNotice(null);
    const result = await request<{ url: string }>(`/api/booking-requests/${item.id}/payment`, 'POST', { locale }, undefined, actor);
    if (epoch !== version.current) return;
    setBusy(null);
    if (!result.ok && result.code === 'AUTH_REQUIRED') { expire(); return; }
    if (result.ok && typeof result.data?.url === 'string') {
      try {
        const target = new URL(result.data.url, window.location.origin);
        if (target.protocol === 'https:' || (target.protocol === 'http:' && target.origin === window.location.origin)) {
          window.location.assign(target.href);
          return;
        }
      } catch { /* Fall through to the checkout error and refresh the request. */ }
    }
    if (!result.ok && result.code === 'FORBIDDEN') setNotice(t('Payments are not available right now.', '付款功能暫未開放。'));
    else if (!result.ok && result.code === 'CONFLICT') setNotice(t('This payment can no longer be completed. Check the status below.', '此付款已無法完成，請查看下方狀態。'));
    else setNotice(t('Checkout could not be started.', '未能開始付款。'));
    await load();
  };

  if (authRequired) {
    return (
      <section className="k-page" data-testid="my-booking-requests">
        <h1>{t('Your booking requests', '你的預訂申請')}</h1>
        <p><a className="k-btn" href={href('sign-in') + '?next=' + encodeURIComponent(href('requests') + (historyAnchor ? '#experiences' : ''))}>{t('Sign in to see your requests', '登入後查看你的申請')}</a></p>
      </section>
    );
  }

  return (
    <section className="k-page" data-testid="my-booking-requests">
      <h1>{t('Your booking requests', '你的預訂申請')}</h1>
      <p>{t('Check the creator’s reply and the status of each date request here.', '在這裡查看創作者的回覆及每項日期申請的狀態。')}</p>
      <p><a href="#experiences">{t('Experience bookings and saved experiences', '體驗預訂紀錄及收藏的體驗')}</a></p>
      {checkoutReturn && <p role="status" data-testid="my-booking-checkout-return">
        {t('Check the status on your request. Payment updates can take a moment to appear.', '請查看申請的狀態。付款紀錄可能需要一點時間才會更新。')}{' '}
        <button className="k-btn" type="button" disabled={state === 'loading' || Boolean(busy) || loadingMore} onClick={() => void load()}>{t('Refresh status', '更新狀態')}</button>
      </p>}
      {upcoming.length > 0 && (
        <section className="k-card" data-testid="my-upcoming-bookings" aria-labelledby="my-upcoming-title" style={{ marginBottom: '12px' }}>
          <h2 id="my-upcoming-title" style={{ marginTop: 0 }}>{t('Starting soon', '即將出發')}</h2>
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: '8px' }}>
            {upcoming.map((trip) => (
              <li key={trip.id} data-testid="my-upcoming-trip" data-days-until={trip.daysUntil} style={{ borderTop: '1px solid var(--k-border, #e2e8f0)', paddingTop: '8px' }}>
                <strong>{trip.guideTitle}</strong> · {trip.startsOn}{trip.endsOn ? ` – ${trip.endsOn}` : ''} · {trip.partySize} {t('people', '人')}
                <span className="k-meta" style={{ marginLeft: '6px' }}>
                  {trip.daysUntil === 0 ? t('today', '今天') : `${trip.daysUntil} ${t('days to go', '天後')}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {state === 'loading' && <p role="status">{t('Loading your requests…', '正在載入申請…')}</p>}
      {state === 'error' && <p role="alert">{t('Your requests could not be loaded.', '暫時未能載入申請。')} <button type="button" className="k-btn" onClick={() => void load()}>{t('Retry', '重試')}</button></p>}
      {notice && <p role="status" data-testid="my-booking-notice">{notice}</p>}
      {state === 'ready' && items && items.length === 0 && (
        <p data-testid="my-booking-empty">{t('No requests yet.', '尚未有申請。')} <a href={href('explore')}>{t('Browse guides', '瀏覽攻略')}</a></p>
      )}
      {state === 'ready' && items && items.length > 0 && (
        <div role="group" aria-label={t('Filter requests', '篩選申請')} style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '8px 0' }}>
          {FILTERS.map(([key, en, zh, count]) => (
            <button key={key} type="button" className={filter === key ? 'k-btn primary' : 'k-btn'} aria-pressed={filter === key} onClick={() => setFilter(key)} data-testid={`my-booking-filter-${key}`}>
              {t(en, zh)} ({count})
            </button>
          ))}
        </div>
      )}
      {state === 'ready' && items && items.length > 0 && filtered.length === 0 && (
        <p data-testid="my-booking-filter-empty">{t('No requests in this view.', '此篩選下沒有申請。')}</p>
      )}
      {state === 'ready' && filtered.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: '10px' }}>
          {filtered.map((item) => (
            <li key={item.id} className="k-card" data-testid="my-booking-row" data-status={item.status}>
              <h2 style={{ marginTop: 0 }}>{item.guideTitle ? <a href={href('g/' + item.guideId)}>{item.guideTitle}</a> : t('Guide unavailable', '攻略暫未能查看')}</h2>
              <p className="k-meta">{item.creatorName && <>{t('By', '作者')} {item.creatorName} · </>}{item.startsOn}{item.endsOn ? ` – ${item.endsOn}` : ''} · {item.partySize} {t('people', '人')}</p>
              <p>{t(LABEL[item.status][0], LABEL[item.status][1])}</p>
              {item.responseNote && <p className="k-meta" data-testid="my-booking-response-note">{t('Creator note', '創作者備註')}: {item.responseNote}</p>}
              {item.status === 'awaiting_payment' && item.amountMinor != null && (
                <div className="k-card" data-testid="my-booking-payment" style={{ marginTop: '8px' }}>
                  <p className="k-meta">
                    {t('Amount due', '應付金額')}: <strong data-testid="my-booking-payment-amount">{formatMoneyMinor(item.amountMinor, item.currency ?? 'HKD')}</strong>
                    {item.deadlineAt ? ` · ${t('pay before', '請於此前付款')} ${formatPaymentDeadline(item.deadlineAt)}` : ''}
                  </p>
                  {item.paymentsEnabled ? (
                    <button type="button" className="k-btn primary" disabled={Boolean(busy) || loadingMore} onClick={() => void pay(item)} data-testid="my-booking-pay">
                      {busy === item.id ? t('Opening checkout…', '正在開啟付款…') : t(`Pay ${formatMoneyMinor(item.amountMinor, item.currency ?? 'HKD')}`, `付款 ${formatMoneyMinor(item.amountMinor, item.currency ?? 'HKD')}`)}
                    </button>
                  ) : (
                    <p role="status" data-testid="my-booking-payment-paused">{t('Payment is paused. Your request is still accepted.', '付款功能暫停，你的申請仍已接受。')}</p>
                  )}
                </div>
              )}
              {(item.status === 'paid' || (item.status === 'completed' && item.paymentStatus === 'paid')) && item.amountMinor != null && (
                <p className="k-meta" data-testid="my-booking-paid">{t('Paid', '已付款')}: {formatMoneyMinor(item.amountMinor, item.currency ?? 'HKD')}</p>
              )}
              {item.status === 'requested' && (
                <button type="button" className="k-btn" disabled={Boolean(busy) || loadingMore} onClick={() => void withdraw(item.id)} data-testid="my-booking-withdraw">
                  {busy === item.id ? t('Withdrawing…', '撤回中…') : t('Withdraw', '撤回')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {state === 'ready' && hasMore && cursor && (
        <button type="button" className="k-btn" disabled={loadingMore || Boolean(busy)} onClick={() => void load(cursor)} data-testid="my-booking-load-more" style={{ marginTop: '10px' }}>
          {loadingMore ? t('Loading…', '載入中…') : t('Load older requests', '載入更早的申請')}
        </button>
      )}
      <div id="experiences">
        {account && <ExperienceHistory key={account} actorId={account} onExpired={expire} />}
        {!account && state === 'error' && <a className="k-btn" href={href('trips')}>{t('Back to trips', '返回旅程')}</a>}
      </div>
    </section>
  );
}
