'use client';

import { useEffect, useRef, useState } from 'react';
import { uuid } from '../../lib/api/validation';
import { useApp } from './ui';

const path = '/api/ops/email/pilot';
const maxWindowMs = 45 * 60_000;
type Input = { guide: string; travellerId: string; startsOn: string; endsOn: string };
type Checked = { id: string; guideId: string; travellerId: string; creatorId: string; startsOn: string; endsOn: string };
type Arm = Checked & { action: 'arm'; expiresAt: string };
type PilotStatus = {
  id: string;
  state: 'active' | 'expired' | 'revoked';
  expiresAt: string;
  bookingId: string | null;
  bookingStatus: string | null;
  pending: number;
  sending: number;
  failed: number;
  events: { type: string; status: string; providerId: string | null }[];
};

function guideIdFromLink(value: string) {
  try {
    const url = new URL(value.trim(), window.location.origin);
    if (!['https://kinnso-os.vercel.app', window.location.origin].includes(url.origin) || url.username || url.password) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    return parts.length === 3 && ['en', 'zh-hk'].includes(parts[0].toLowerCase()) && parts[1] === 'g' && uuid(parts[2])
      ? parts[2].toLowerCase() : null;
  } catch {
    return null;
  }
}

export function OpsBookingEmailPilot({ actorId, globalOff, signal, onDenied }: {
  actorId: string;
  globalOff: boolean;
  signal: AbortSignal;
  onDenied: () => void;
}) {
  const { t } = useApp();
  const [input, setInput] = useState<Input>({ guide: '', travellerId: '', startsOn: '', endsOn: '' });
  const [checked, setChecked] = useState<Checked | null>(null);
  const [expires, setExpires] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [statusId, setStatusId] = useState('');
  const [status, setStatus] = useState<PilotStatus | null>(null);
  const [pendingArm, setPendingArm] = useState<Arm | null>(null);
  const [needsStatus, setNeedsStatus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const running = useRef(false);
  const storageKey = `kinnso:booking-email-pilot:${actorId}`;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function call(url: string, body?: object) {
    const headers: Record<string, string> = { 'X-Kinnso-Intent-Actor': actorId };
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, { method: body ? 'POST' : 'GET', headers, cache: 'no-store',
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) });
    if (signal.aborted) throw new Error('denied');
    if (response.status === 401 || response.status === 403) { onDenied(); throw new Error('denied'); }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) {
      const reason = result?.reason ?? (response.status === 404 ? 'missing' : response.status === 409 ? 'conflict' : response.status === 400 ? 'invalid' : 'unavailable');
      throw new Error(reason);
    }
    return result.data;
  }

  function report(reason: unknown) {
    if (signal.aborted || !(reason instanceof Error) || reason.message === 'denied') return;
    const messages: Record<string, string> = {
      invalid_pilot_guide: t('Use a verified free guide that is available on the selected dates.', '請使用已核實且在所選日期可預約的免費攻略。'),
      invalid_pilot_recipients: t('Check the participants’ accounts and booking email preferences.', '請核對參加者的帳戶及預訂電郵偏好。'),
      conflict: t('Check the current pilot and outbox status. Booking email may already be active or queued.', '請核對目前測試及寄件佇列狀態。預訂電郵可能已啟用或正在排隊。'),
      missing: statusId.trim() ? t('No pilot was found for this reference.', '找不到此編號的測試。') : t('There is no active pilot or outstanding pilot email.', '目前沒有啟用中的測試或待處理的測試電郵。'),
      invalid: t('Check the guide link, participant ID, and dates.', '請核對攻略連結、參加者編號及日期。'),
    };
    setError(messages[reason.message] ?? t('The pilot service is unavailable. Retry or check its status.', '測試服務暫時無法使用。請重試或核對狀態。'));
  }

  async function execute(operation: () => Promise<void>) {
    if (running.current || signal.aborted) return;
    running.current = true;
    setBusy(true); setError(''); setMessage('');
    try { await operation(); }
    catch (reason) { report(reason); }
    finally { running.current = false; if (!signal.aborted) setBusy(false); }
  }

  function remember(id: string) {
    setStatusId(id);
    try { sessionStorage.setItem(storageKey, id); } catch { /* The reference remains visible for manual recovery. */ }
  }

  async function refreshStatus(id: string) {
    if (id && !uuid(id)) throw new Error('invalid');
    const data = await call(id ? `${path}?id=${encodeURIComponent(id)}` : path);
    if (!uuid(data?.id) || (id && data.id !== id) || !Array.isArray(data.events)) throw new Error('unavailable');
    if (signal.aborted) return;
    remember(data.id);
    setStatus(data); setPendingArm(null); setNeedsStatus(false); setChecked(null); setConfirmed(false);
  }

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (uuid(saved)) setStatusId(saved);
    } catch { /* The operator can enter a reference directly. */ }
  }, [storageKey]);

  function edit(field: keyof Input, value: string) {
    setInput(current => ({ ...current, [field]: value }));
    setChecked(null); setConfirmed(false); setError(''); setMessage('');
  }

  async function check() {
    const guideId = guideIdFromLink(input.guide);
    if (!guideId || !uuid(input.travellerId.trim()) || !input.startsOn || (input.endsOn && input.endsOn < input.startsOn)) throw new Error('invalid');
    setChecked(null); setConfirmed(false);
    const command = { id: crypto.randomUUID(), guideId, travellerId: input.travellerId.trim(),
      startsOn: input.startsOn, endsOn: input.endsOn || input.startsOn };
    const data = await call(path, { action: 'check', ...command });
    if (!data?.eligible || !data.workerRecipientsAvailable || !uuid(data.creatorId)) throw new Error('unavailable');
    if (signal.aborted) return;
    setChecked({ ...command, creatorId: data.creatorId });
    setMessage(t('Guide, participant preferences, and worker access passed.', '攻略、參加者偏好及寄件程式存取檢查均已通過。'));
  }

  async function arm() {
    if (!globalOff || (!pendingArm && (!checked || !confirmed))) return;
    const expiry = new Date(expires).getTime();
    const remaining = expiry - Date.now();
    if (!pendingArm && (!Number.isFinite(remaining) || remaining <= 0 || remaining > maxWindowMs)) {
      setError(t('Choose an end time within the next 45 minutes.', '請選擇未來 45 分鐘內的結束時間。'));
      return;
    }
    const command = pendingArm ?? { ...checked!, action: 'arm' as const, expiresAt: new Date(expiry).toISOString() };
    remember(command.id);
    setStatus(null); setPendingArm(command);
    try {
      await call(path, command);
    } catch (reason) {
      if (signal.aborted) return;
      if (reason instanceof Error && ['invalid', 'invalid_pilot_guide', 'invalid_pilot_recipients', 'conflict'].includes(reason.message)) {
        // A conflict may follow an accepted write with a lost response. Check by ID before editing.
        setNeedsStatus(true);
      }
      throw reason;
    }
    setNeedsStatus(true);
    await refreshStatus(command.id);
  }

  async function lookup() {
    try { await refreshStatus(statusId.trim().toLowerCase()); }
    catch (reason) {
      if (reason instanceof Error && reason.message === 'missing' && pendingArm && needsStatus) {
        setPendingArm(null); setNeedsStatus(false); setChecked(null); setConfirmed(false);
      }
      throw reason;
    }
  }

  async function revoke() {
    if (!status || status.state === 'revoked') return;
    await call(path, { action: 'revoke', id: status.id });
    await refreshStatus(status.id);
    setMessage(t('Pilot closed. Check the in-flight count before recording closure.', '測試已關閉。記錄結束前請核對處理中的電郵數量。'));
  }

  const state = status && { active: t('Active', '啟用中'), expired: t('Expired', '已到期'), revoked: t('Closed', '已關閉') }[status.state];
  const booking = status?.bookingStatus && ({ requested: t('Requested', '已提出'), accepted: t('Accepted', '已接受'),
    withdrawn: t('Withdrawn', '已撤回'), declined: t('Declined', '已婉拒'), completed: t('Completed', '已完成') }[status.bookingStatus] ?? status.bookingStatus);
  const deliveryLabels: Record<string, string> = { pending: t('Pending', '待寄送'), sending: t('Sending', '寄送中'),
    sent: t('Accepted by provider', '電郵服務商已接受'), failed: t('Failed', '失敗') };
  const locked = busy || Boolean(pendingArm) || Boolean(status && (status.state === 'active' || status.pending > 0 || status.sending > 0));
  return <section className="k-card" aria-labelledby="booking-email-pilot-title">
    <h2 id="booking-email-pilot-title">{t('One-booking pilot', '單一預訂電郵測試')}</h2>
    <form onSubmit={event => { event.preventDefault(); void execute(check); }}>
      <fieldset disabled={locked || !globalOff} style={{ border: 0, padding: 0, display: 'grid', gap: '8px' }}>
        <label>{t('Public guide link', '公開攻略連結')} <input required value={input.guide} onChange={event => edit('guide', event.target.value)} /></label>
        <label>{t('Traveller account ID', '旅客帳戶編號')} <input required value={input.travellerId} onChange={event => edit('travellerId', event.target.value)} /></label>
        <label>{t('Travel start date', '旅程開始日期')} <input type="date" required value={input.startsOn} onChange={event => edit('startsOn', event.target.value)} /></label>
        <label>{t('Travel end date (optional)', '旅程結束日期（可選）')} <input type="date" min={input.startsOn || undefined} value={input.endsOn} onChange={event => edit('endsOn', event.target.value)} /></label>
        <button type="submit" className="k-btn">{t('Check pilot readiness', '檢查測試準備狀態')}</button>
      </fieldset>
    </form>
    {checked && <fieldset disabled={busy || !globalOff || Boolean(pendingArm)} style={{ border: 0, padding: 0, marginTop: '12px' }}>
      <label>{t('End the pilot at', '測試結束時間')} ({timeZone}) <input type="datetime-local" value={expires} onChange={event => { setExpires(event.target.value); setConfirmed(false); }} /></label>
      <label style={{ display: 'block' }}><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} /> {t('Both participants consent and the owner approved this window, starting now.', '兩位參加者均已同意，且負責人已批准由現在開始的測試時段。')}</label>
      <button type="button" className="k-btn primary" disabled={!confirmed || !expires} onClick={() => void execute(arm)}>{t('Arm one-booking pilot', '啟用單一預訂測試')}</button>
    </fieldset>}
    {pendingArm && <div className="k-actions">
      <button type="button" className="k-btn" disabled={busy || needsStatus || !globalOff} onClick={() => void execute(arm)}>{t('Retry the same activation', '重試相同的啟用操作')}</button>
    </div>}
    <form onSubmit={event => { event.preventDefault(); void execute(lookup); }}>
      <label>{t('Pilot reference', '測試編號')} <input value={statusId} disabled={busy || Boolean(pendingArm)} onChange={event => { setStatusId(event.target.value); setStatus(null); }} /></label>
      <button type="submit" className="k-btn" disabled={busy}>{t('Refresh pilot status', '更新測試狀態')}</button>
    </form>
    {status && <div>
      <dl>
        <dt>{t('Authorization', '授權')}</dt><dd>{state}</dd>
        <dt>{t('Expires', '到期時間')}</dt><dd><time dateTime={status.expiresAt}>{new Date(status.expiresAt).toLocaleString()}</time></dd>
        <dt>{t('Booking', '預訂')}</dt><dd>{status.bookingId ? `${booking ?? ''} · ${status.bookingId}` : t('Waiting for the matching request', '等待相符的申請')}</dd>
        <dt>{t('Pending / In flight / Failed', '待寄送／處理中／失敗')}</dt><dd>{status.pending} / {status.sending} / {status.failed}</dd>
      </dl>
      {status.events.length > 0 && <ul>{status.events.map(event => <li key={event.type}>
        {event.type === 'booking.requested' ? t('Creator request email', '創作者申請電郵') : t('Traveller acceptance email', '旅客接受通知電郵')}
        {' · '}{deliveryLabels[event.status] ?? event.status}
        {event.providerId && <> · <code>{event.providerId}</code></>}
      </li>)}</ul>}
      {status.state !== 'revoked' && <button type="button" className="k-btn" disabled={busy} onClick={() => void execute(revoke)}>{t('Close pilot', '關閉測試')}</button>}
    </div>}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
