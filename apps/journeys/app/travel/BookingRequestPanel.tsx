'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { uuid } from '../../lib/api/validation';
import { subscribeAccountInvalidation } from '../../lib/trips/local-drafts';
import { useWorkspaceRecovery } from './useWorkspaceRecovery';
import { useApp } from './ui';

type Translate = (en: string, zh: string) => string;
type Range = { startsOn: string; endsOn: string };
type BookingRequest = { id: string; guideId: string; startsOn: string; endsOn: string | null; partySize: number; status: string };
type Draft = { startsOn: string; endsOn: string; partySize: number; note: string };
type Command = { guideId: string; startsOn: string; endsOn: string | null; partySize: number; message: string };

const STATUS_LABEL: Record<string, [string, string]> = {
  requested: ['Waiting for the creator', '等待創作者回覆'],
  accepted: ['Creator accepted', '創作者已接受'],
  declined: ['Creator declined', '創作者已婉拒'],
  withdrawn: ['Withdrawn', '已撤回'],
  completed: ['Completed', '已完成'],
  awaiting_payment: ['Accepted · payment due', '已接受 · 待付款'],
  paid: ['Paid · confirmed', '已付款 · 已確認'],
  payment_expired: ['Payment window closed', '付款期限已過'],
  refunded: ['Refunded', '已退款'],
};
const english: Translate = en => en;
const chinese: Translate = (_, zh) => zh;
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

function BookingForm({ actorId, guideId, unavailable, onExpired, onSent, t }: {
  actorId: string; guideId: string; unavailable: Range[]; onExpired: () => void; onSent: () => void; t: Translate;
}) {
  const [form, setForm] = useState(emptyDraft);
  const [edited, setEdited] = useState(false);
  const [pending, setPending] = useState<{ id: string; command: Command } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const sending = useRef(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);

  const recovery = useWorkspaceRecovery({ actorId, scope: `booking-request:${guideId}`, authorized: true,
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

  function edit(patch: Partial<Draft>) {
    setForm(current => ({ ...current, ...patch }));
    setEdited(true);
  }

  async function submit() {
    if (!recovery.ready || sending.current) return;
    if (!pending && unavailable.some(range => range.startsOn <= (form.endsOn || form.startsOn) && range.endsOn >= form.startsOn)) {
      setError(t('The creator is unavailable on those dates. Pick another range.', '創作者在這些日期不可預約，請選擇其他日期。'));
      return;
    }
    const action = pending ?? { id: crypto.randomUUID(), command: { guideId, startsOn: form.startsOn,
      endsOn: form.endsOn || null, partySize: form.partySize, message: form.note } };
    sending.current = true;
    const own = generation.current;
    setBusy(true); setMessage(''); setError('');
    try {
      if (!pending) {
        try { await recovery.retain(action); } catch {
          if (own === generation.current) setError(t('The draft could not be saved on this device. Refresh to recover any pending request.', '無法在此裝置儲存草稿。請重新載入以復原待確認的申請。'));
          return;
        }
        if (own !== generation.current) return;
        setPending(action);
      }
      const response = await fetch('/api/booking-requests', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Kinnso-Intent-Actor': actorId },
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
        setPending(null); setForm(next); setEdited(false);
        setMessage(t('Request saved. Check My requests for the latest status.', '申請已儲存。請到「我的申請」查看最新狀態。'));
        onSent();
        return;
      }
      if (payload?.ok !== false || ![400, 403, 404, 409, 429].includes(response.status)) return;
      await recovery.release(action.id);
      if (own !== generation.current) return;
      setPending(null);
      if (response.status === 429) setError(t('Too many requests in 24 hours. Try again tomorrow.', '24 小時內申請過多，請明天再試。'));
      else if (response.status === 409) setError(t('This request reference was already used. Check My requests before submitting again.', '此申請編號已使用。請先到「我的申請」核對，再重新提交。'));
      else if (payload.reason === 'dates-unavailable') setError(t('The creator is unavailable on those dates. Pick another range.', '創作者在這些日期不可預約，請選擇其他日期。'));
      else if (response.status === 404 || ['creator-unavailable', 'guide-unavailable'].includes(payload.reason)) setError(t('This guide or creator is currently unavailable for bookings.', '此攻略或創作者目前無法接受預約。'));
      else setError(t('Check the dates, party size and message.', '請檢查日期、人數及訊息。'));
    } catch {
      // Keep the saved command so the next attempt uses the same request ID and fields.
    } finally {
      sending.current = false;
      if (own === generation.current) setBusy(false);
    }
  }

  return <>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <fieldset disabled={!recovery.ready || busy || Boolean(pending)} style={{ display: 'grid', gap: '8px', maxWidth: '32rem', border: 0, padding: 0 }}>
        <label>{t('Preferred start date', '希望開始日期')}
          <input type="date" required min={iso(0)} value={form.startsOn} onChange={event => edit({ startsOn: event.target.value })} data-testid="booking-request-start" />
        </label>
        <label>{t('End date (optional)', '結束日期（可選）')}
          <input type="date" min={form.startsOn} value={form.endsOn} onChange={event => edit({ endsOn: event.target.value })} data-testid="booking-request-end" />
        </label>
        <label>{t('Party size', '人數')}
          <select value={form.partySize} onChange={event => edit({ partySize: Number(event.target.value) })} data-testid="booking-request-party">
            {Array.from({ length: 10 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
          </select>
        </label>
        <label>{t('Message to the author (optional)', '給作者的訊息（可選）')}
          <textarea rows={3} maxLength={1000} value={form.note} onChange={event => edit({ note: event.target.value })} data-testid="booking-request-note" />
        </label>
      </fieldset>
      {pending
        ? <button type="button" className="k-btn primary" disabled={busy || !recovery.ready} onClick={() => void submit()}>{busy ? t('Sending…', '送出中…') : t('Retry the same request', '重試相同申請')}</button>
        : <button type="submit" className="k-btn primary" disabled={busy || !recovery.ready} data-testid="booking-request-submit">{busy ? t('Sending…', '送出中…') : t('Send request', '送出申請')}</button>}
    </form>
    {message && <p role="status" data-testid="booking-request-message">{message}</p>}
    {(error || recovery.error || (pending && !busy)) && <p role="alert" data-testid="booking-request-error">{error || (pending
      ? t('The result is uncertain. Retry this request to check what was saved.', '申請結果未明。請重試同一申請以核對儲存結果。')
      : t('The draft could not be restored on this device. Refresh to try again.', '無法在此裝置復原草稿。請重新載入後再試。'))}</p>}
  </>;
}

/** A date request and the current traveller's related bookings. */
export function BookingRequestPanel({ guideId, locale = 'en' }: { guideId: string; locale?: string }) {
  const app = useApp();
  const t = app?.t ?? (locale === 'zh-HK' ? chinese : english);
  const href = (path: string) => app ? app.href(path) : `/${locale}/${path}`;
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
  const expire = useCallback(() => {
    generation.current++;
    actor.current = null;
    setActorId(null); setItems([]); setAuthRequired(true); setError('');
    setWithdrawal(''); setWithdrawNotice('');
  }, []);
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
      if (own === generation.current) setError(t('Your booking requests could not be loaded.', '預訂申請暫時未能載入。'));
    }
  }, [guideId, expire, t]);

  useEffect(() => {
    void load();
    const unsubscribe = subscribeAccountInvalidation(next => {
      if (next === actor.current && next !== null) return;
      expire();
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
      setWithdrawNotice(response.ok ? t('Request withdrawn.', '申請已撤回。') : t('Check the current request status.', '請查看申請的最新狀態。'));
    } catch {
      if (actor.current === owner) setWithdrawNotice(t('Check the current request status.', '請查看申請的最新狀態。'));
    } finally {
      withdrawing.current = false;
      if (actor.current === owner) { await load(); setWithdrawal(''); }
    }
  }

  return (
    <section className="k-card" aria-labelledby="booking-request-title" data-testid="booking-request-panel">
      <h2 id="booking-request-title" style={{ marginTop: 0 }}>{t('Request a date with the author', '向作者預約日期')}</h2>
      <p className="k-meta"><a href={href('requests')}>{t('See all your requests', '查看你所有申請')}</a></p>
      <p className="k-meta">{t('The creator reviews your request before confirming a booking. Sending a request does not charge you.', '創作者會先審閱你的申請，再確認預訂。提出申請毋須付款。')}</p>
      {unavailable.length > 0 && <p className="k-meta" data-testid="booking-request-unavailable">
        {t('Unavailable dates', '不可預約日期')} {unavailable.map(range => `${range.startsOn}${range.endsOn !== range.startsOn ? ` – ${range.endsOn}` : ''}`).join(', ')}
      </p>}
      {authRequired && <p><a className="k-btn" href={`${href('sign-in')}?next=${encodeURIComponent(href(`g/${guideId}`))}`}>
        {t('Sign in to request a date', '登入後提出預約')}
      </a></p>}
      {actorId && <BookingForm key={`${actorId}:${guideId}`} actorId={actorId} guideId={guideId} unavailable={unavailable} onExpired={expire} onSent={load} t={t} />}
      {error && <p role="alert">{error} <button className="k-btn" type="button" onClick={() => void load()}>{t('Retry', '重試')}</button></p>}
      {items.length > 0 && <div style={{ marginTop: '12px' }}>
        <h3>{t('Your requests for this guide', '你對此攻略的申請')}</h3>
        <ul>{items.map(item => <li key={item.id} data-testid="booking-request-row" data-status={item.status}>
          <strong>{item.startsOn}{item.endsOn ? ` – ${item.endsOn}` : ''}</strong> · {item.partySize} {t('people', '人')} · {t(...(STATUS_LABEL[item.status] ?? ['Status unavailable', '暫無狀態']))}
          {item.status === 'requested' && <button type="button" className="k-btn" disabled={Boolean(withdrawal)} onClick={() => void withdraw(item.id)} data-testid="booking-request-withdraw">{t('Withdraw', '撤回')}</button>}
        </li>)}</ul>
        {withdrawNotice && <p role="status">{withdrawNotice}</p>}
      </div>}
    </section>
  );
}
