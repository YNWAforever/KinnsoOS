'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { EmailConfiguration } from '../../lib/email/config';
import { subscribeAccountInvalidation } from '../../lib/trips/local-drafts';
import { useApp } from './ui';
import { OpsBookingEmailPilot } from './OpsBookingEmailPilot';

const testPath = '/api/ops/email/test';
const retryWindowMs = 24 * 60 * 60 * 1000;

type SelfTestConfiguration = EmailConfiguration & { recipientPresent: boolean };
type Outbox = { enabled: boolean; pending: number; failed: number };
type StatusRead<T> = { data?: T; denied?: boolean };
type Outcome = 'accepted' | 'unknown' | 'expired' | 'rejected' | 'unavailable' | 'mailbox-missing' | 'simulated';

async function readStatus<T>(path: string, actorId: string, signal: AbortSignal): Promise<StatusRead<T>> {
  try {
    const response = await fetch(path, {
      cache: 'no-store',
      headers: { 'X-Kinnso-Intent-Actor': actorId },
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
    if (response.status === 401 || response.status === 403) return { denied: true };
    if (!response.ok) return {};
    const result = await response.json();
    return result?.ok === true && result.data ? { data: result.data } : {};
  } catch {
    return {};
  }
}

export function OpsEmailWorkspace({ actorId, enabled }: { actorId: string | null; enabled: boolean }) {
  const { t, href } = useApp();
  const [status, setStatus] = useState<{ configuration?: SelfTestConfiguration; outbox?: Outbox } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [invalidated, setInvalidated] = useState(false);
  const [denied, setDenied] = useState(false);
  const [sending, setSending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const session = useRef<AbortController | null>(null);
  const attempt = useRef<{ key: string; expiresAt: number; pending: boolean } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    session.current = controller;
    const unsubscribe = subscribeAccountInvalidation(next => {
      if (next === actorId) return;
      controller.abort();
      attempt.current = null;
      setInvalidated(true);
      setStatus(null);
      setSending(false);
      setOutcome(null);
    });
    return () => {
      controller.abort();
      unsubscribe();
    };
  }, [actorId]);

  useEffect(() => {
    if (!actorId || !enabled || invalidated || !session.current) return;
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, session.current.signal]);
    void Promise.all([
      readStatus<SelfTestConfiguration>(testPath, actorId, signal),
      readStatus<Outbox>('/api/ops/email/outbox', actorId, signal),
    ]).then(([configuration, outbox]) => {
      if (signal.aborted) return;
      const forbidden = Boolean(configuration.denied || outbox.denied);
      setDenied(forbidden);
      setStatus(forbidden ? {} : { configuration: configuration.data, outbox: outbox.data });
      if (forbidden) setOutcome(null);
    });
    return () => request.abort();
  }, [actorId, enabled, invalidated, refresh]);

  const configuration = status?.configuration;
  const outbox = status?.outbox;
  const senderReady = Boolean(configuration?.provider === 'resend' && configuration.configured && configuration.siteUrlPresent && configuration.from);
  const mailboxMissing = configuration?.recipientPresent === false;
  const ready = senderReady && !mailboxMissing;

  async function sendTest() {
    const signal = session.current?.signal;
    if (!actorId || !ready || denied || !signal || signal.aborted || attempt.current?.pending) return;
    const retrying = Boolean(attempt.current);
    const current = attempt.current ?? {
      key: crypto.randomUUID(),
      expiresAt: Date.now() + retryWindowMs,
      pending: false,
    };
    if (Date.now() >= current.expiresAt) {
      setOutcome('expired');
      return;
    }
    attempt.current = current;
    current.pending = true;
    setSending(true);
    setOutcome(null);
    let result: Outcome = 'unknown';
    try {
      const response = await fetch(testPath, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'X-Kinnso-Intent-Actor': actorId, 'Idempotency-Key': current.key },
        signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
      });
      if (signal.aborted) return;
      if (response.status === 401 || response.status === 403) {
        setDenied(true);
        setStatus({});
        return;
      }
      const body = await response.json();
      if (response.ok && body?.ok === true && body.data?.delivered === true) {
        result = body.data.provider === 'resend' ? 'accepted' : 'simulated';
      } else if (!retrying && response.ok && body?.ok === true && body.data?.delivered === false) {
        if (body.data.reason === 'provider-rejected') result = 'rejected';
        else if (body.data.reason === 'recipient-email-missing') result = 'mailbox-missing';
        else if (['provider-not-configured', 'service-role-missing', 'recipient-lookup-failed'].includes(body.data.reason)) result = 'unavailable';
      }
    } catch {
      // The provider may have accepted the message before the response was lost.
    } finally {
      current.pending = false;
      if (!signal.aborted) {
        setSending(false);
        if (result !== 'unknown') attempt.current = null;
      }
    }
    if (!signal.aborted) setOutcome(result);
  }

  const title = t('Booking email', '預訂電郵');
  if (!actorId || invalidated) {
    return <section className="k-page"><h1>{title}</h1><Link href={href('sign-in') + '?next=' + encodeURIComponent(href('ops?view=email'))}>{t('Sign in to continue', '登入後繼續')}</Link></section>;
  }
  if (!enabled || denied) {
    return <section className="k-page"><h1>{title}</h1><p role="alert">{denied ? t('An active Operations account is required.', '請使用有效的營運帳戶。') : t('The Operations service is unavailable.', '營運服務暫時無法使用。')}</p></section>;
  }

  const unknown = t('Unknown', '未能確認');
  const messages = {
    accepted: t('Accepted by Resend. Check your account inbox and spam folder for the test email.', 'Resend 已接受寄送。請查看帳戶的收件匣及垃圾郵件資料夾。'),
    unknown: t('The send outcome is unknown. Check your inbox or retry this same test.', '目前未能確認寄送結果。請查看收件匣，或重試同一次測試。'),
    expired: t('The retry window has expired. Check your inbox before starting a new test.', '重試時限已過。開始新的測試前，請先查看收件匣。'),
    rejected: t('Resend rejected the test. Check the sender verification and API key permissions.', 'Resend 拒絕寄送測試電郵。請檢查寄件者驗證及 API 金鑰權限。'),
    unavailable: t('The sender configuration is unavailable. Refresh the status and try again.', '暫時無法取得寄件設定。請更新狀態後再試。'),
    'mailbox-missing': t('Your signed-in account has no email address. Sign in with an Operations account that has a mailbox.', '目前登入的帳戶沒有電郵地址。請以有電郵信箱的營運帳戶登入。'),
    simulated: t('The test adapter completed a simulation. Check the provider configuration.', '測試模式已完成模擬。請檢查電郵供應商設定。'),
  };
  return <section className="k-page">
    <div className="k-page-heading">
      <h1>{title}</h1>
      <Link className="k-btn" href={href('ops')}>{t('Operations queue', '營運待辦')}</Link>
    </div>
    <section className="k-card" aria-labelledby="booking-email-status">
      <h2 id="booking-email-status">{t('Delivery status', '寄送狀態')}</h2>
      {status === null ? <p role="status">{t('Checking email status…', '正在檢查電郵狀態…')}</p> : <dl>
        <dt>{t('Sender', '寄件者')}</dt><dd>{configuration?.from ?? unknown}</dd>
        <dt>{t('Resend configuration', 'Resend 設定')}</dt><dd>{configuration ? senderReady ? t('Ready to test', '可進行測試') : t('Incomplete', '未完成') : unknown}</dd>
        <dt>{t('Automatic booking emails', '自動預訂電郵')}</dt><dd>{outbox?.enabled === true ? t('On', '已開啟') : outbox?.enabled === false ? t('Off', '已關閉') : unknown}</dd>
        <dt>{t('Pending', '待寄送')}</dt><dd>{outbox?.pending ?? unknown}</dd>
        <dt>{t('Failed', '寄送失敗')}</dt><dd>{outbox?.failed ?? unknown}</dd>
      </dl>}
      <button type="button" className="k-btn" disabled={status === null || sending} onClick={() => { setStatus(null); setRefresh(value => value + 1); }}>{t('Refresh status', '更新狀態')}</button>
    </section>
    <section className="k-card" aria-labelledby="booking-email-self-test">
      <h2 id="booking-email-self-test">{t('Test email', '測試電郵')}</h2>
      <p>{t('This sends one test message to the email address you signed in with.', '這項測試會寄一封電郵至你登入時使用的電郵地址。')}</p>
      <button type="button" className="k-btn primary" disabled={!ready || sending || outcome === 'expired'} onClick={() => void sendTest()}>
        {sending ? t('Sending…', '正在寄送…') : outcome === 'unknown' ? t('Retry the same test', '重試同一次測試') : t('Send test email to my account', '發送測試電郵至我的帳戶')}
      </button>
      <p role="status">{outcome ? messages[outcome] : mailboxMissing ? messages['mailbox-missing'] : ''}</p>
    </section>
    {session.current && <OpsBookingEmailPilot key={actorId} actorId={actorId} globalOff={outbox?.enabled === false} signal={session.current.signal} onDenied={() => {
      session.current?.abort();
      setDenied(true); setStatus(null); setOutcome(null);
    }}/>}
  </section>;
}
