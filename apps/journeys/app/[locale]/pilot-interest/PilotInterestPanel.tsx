'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import type { PilotInterestAction, PilotInterestLanguage, PilotInterestState } from '../../../lib/pilot-interest/contracts';
import type { PilotInterestNotice } from '../../../lib/pilot-interest/notice';

export const interestCopy = {
  en: {
    title: 'Future pilot interest', intro: 'You can voluntarily register interest in a future Kinnso pilot.',
    signIn: 'Sign in', signUp: 'Create an account', guest: 'Use your account to register or manage your interest.',
    none: 'You have not registered interest.', withdrawn: 'Your interest has been withdrawn.',
    'interested-current': 'Your interest is registered.', 'interested-stale': 'Your interest is registered under an earlier notice.',
    consent: 'I have read the notice and voluntarily agree to register my interest.',
    language: 'Contact language', choose: 'Choose a language', currentLanguage: 'Current contact language',
    join: 'Register interest', renew: 'Renew interest', updateLanguage: 'Update language', withdraw: 'Withdraw interest',
    manage: 'View pilot interest', loading: 'Checking your interest…', retry: 'Check status again',
    saved: 'Your interest preference was saved.', conflict: 'Your interest changed. Review the current status before trying again.',
    noticeChanged: 'The notice changed. Read the current notice before registering or updating your interest.',
    unavailable: 'Pilot interest is temporarily unavailable. Check your status before trying again.',
    auth: 'Your session ended. Sign in again to manage your interest.',
    required: 'Choose a contact language and confirm the notice when requested.',
  },
  'zh-HK': {
    title: '日後試行計劃意向', intro: '你可自願登記對 Kinnso 日後試行計劃的意向。',
    signIn: '登入', signUp: '建立帳戶', guest: '使用你的帳戶登記或管理意向。',
    none: '你尚未登記意向。', withdrawn: '你已撤回意向。',
    'interested-current': '你已登記意向。', 'interested-stale': '你已按較早版本的通知登記意向。',
    consent: '我已閱讀通知，並自願同意登記意向。',
    language: '聯絡語言', choose: '請選擇語言', currentLanguage: '目前的聯絡語言',
    join: '登記意向', renew: '重新確認意向', updateLanguage: '更新語言', withdraw: '撤回意向',
    manage: '查看試行計劃意向', loading: '正在查詢你的意向…', retry: '再次查詢狀態',
    saved: '已儲存你的意向設定。', conflict: '你的意向已變更。請查看目前狀態後再試。',
    noticeChanged: '通知已更新。請閱讀最新通知後再登記或更新意向。',
    unavailable: '暫時未能處理試行計劃意向。請查詢目前狀態後再試。',
    auth: '登入階段已結束。請重新登入以管理意向。',
    required: '請選擇聯絡語言，並按提示確認通知。',
  },
} as const;

const languageNames = { en: 'English', 'zh-HK': '繁體中文' } as const;
export const initialInterestChoice = { language: '', consent: false } as const;

export function interestView(locale: PilotInterestLanguage, state: PilotInterestState | null,
  enabled: boolean, account: boolean, signedOut: boolean, notice?: PilotInterestNotice) {
  const path = `/${locale}/pilot-interest`;
  const interested = state?.status === 'interested-current' || state?.status === 'interested-stale';
  const matches = notice && state?.activeNotice?.version === notice.version && state.activeNotice.digest === notice.digest;
  const action: 'join' | 'updateLanguage' | null = !account && enabled && state && matches && !signedOut
    ? state.status === 'interested-current' ? 'updateLanguage' : 'join'
    : null;
  return {
    path, action, interested,
    visible: !account || enabled || interested,
    consentRequired: action === 'join',
    signIn: `/${locale}/sign-in?next=${encodeURIComponent(path)}`,
    signUp: `/${locale}/sign-up?next=${encodeURIComponent(path)}`,
  };
}

export function interestAcceptance(action: 'join' | 'updateLanguage', revision: number,
  notice: PilotInterestNotice, language: PilotInterestLanguage | '', consent: boolean): PilotInterestAction | null {
  if (!language || (action === 'join' && !consent)) return null;
  return { action, expectedRevision: revision, language, noticeVersion: notice.version, noticeDigest: notice.digest };
}

type Message = 'saved' | 'conflict' | 'noticeChanged' | 'unavailable' | 'auth' | 'required';

export function PilotInterestPanel({ locale, actorId, notice, enabled, account = false }: {
  locale: PilotInterestLanguage; actorId: string | null; notice?: PilotInterestNotice; enabled: boolean; account?: boolean;
}) {
  const copy = interestCopy[locale];
  const router = useRouter();
  const [state, setState] = useState<PilotInterestState | null>(null);
  const [signedOut, setSignedOut] = useState(!actorId);
  const [language, setLanguage] = useState<PilotInterestLanguage | ''>(initialInterestChoice.language);
  const [consent, setConsent] = useState<boolean>(initialInterestChoice.consent);
  const [message, setMessage] = useState<Message>();
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const preserveMessage = useRef(false);

  useEffect(() => {
    if (actorId) void request();
    return () => { pending.current?.abort(); pending.current = null; };
    // The parent keys the panel by account; refresh when a newly rendered notice arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actorId, notice?.digest]);

  function resetChoice() {
    setLanguage(initialInterestChoice.language);
    setConsent(initialInterestChoice.consent);
  }

  async function request(action?: PilotInterestAction) {
    if (pending.current || !actorId) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    resetChoice();
    const keepNoticeMessage = preserveMessage.current;
    if(!keepNoticeMessage) setMessage(undefined);
    preserveMessage.current = false;
    const options = {
      cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-Kinnso-Intent-Actor': actorId },
    } as const;
    async function call(command?: PilotInterestAction) {
      const response = await fetch('/api/pilot-interest', command
        ? { ...options, method: 'POST', body: JSON.stringify(command) }
        : options);
      return { status: response.status, body: await response.json().catch(() => null) };
    }
    try {
      let result = await call(action);
      let outcome: Message | undefined = action ? 'saved' : keepNoticeMessage ? 'noticeChanged' : undefined;
      if (action && (result.status === 409 || result.status === 503)) {
        outcome = result.body?.code === 'NOTICE_CHANGED' ? 'noticeChanged'
          : result.status === 409 ? 'conflict' : 'unavailable';
        result = await call();
      }
      if (controller.signal.aborted) return;
      if (result.status === 401) {
        setSignedOut(true);
        setState(null);
        setMessage('auth');
      } else if (result.status === 200 && result.body?.ok === true) {
        const next: PilotInterestState = result.body.data;
        setState(next);
        if (notice && next.activeNotice && (next.activeNotice.digest !== notice.digest || next.activeNotice.version !== notice.version)) {
          preserveMessage.current = true;
          setMessage('noticeChanged');
          router.refresh();
        } else {
          setMessage(outcome ?? (notice && !next.activeNotice ? 'unavailable' : undefined));
        }
      } else {
        setState(null);
        setMessage('unavailable');
      }
    } catch {
      if (!controller.signal.aborted) {
        setState(null);
        setMessage('unavailable');
      }
    } finally {
      if (!controller.signal.aborted) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  const discoveryEnabled = enabled || (account && Boolean(state?.activeNotice));
  const view = interestView(locale, state, discoveryEnabled, account, signedOut, notice);
  if (!view.visible && !message) return null;

  function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!view.action || !state || !notice) return;
    const action = interestAcceptance(view.action, state.revision, notice, language, consent);
    if (action) void request(action);
    else setMessage('required');
  }

  return <section className={account ? 'k-card' : 'k-auth-card'} aria-label={copy.title}>
    {account ? <h2>{copy.title}</h2> : <><h1>{copy.title}</h1><p>{copy.intro}</p></>}
    {account && discoveryEnabled && <a href={view.path}>{copy.manage}</a>}
    {notice?.paragraphs[locale].map(paragraph => <p key={paragraph}>{paragraph}</p>)}
    {signedOut && <div className="k-auth-links">
      <p>{copy.guest}</p><a href={view.signIn}>{copy.signIn}</a><a href={view.signUp}>{copy.signUp}</a>
    </div>}
    {state && (!account || view.interested || message === 'saved') && <p>{copy[state.status]}</p>}
    {state && 'chosenLanguage' in state && (!account || !discoveryEnabled) &&
      <p>{copy.currentLanguage} — <span lang={state.chosenLanguage}>{languageNames[state.chosenLanguage]}</span></p>}
    <p role="status" aria-live="polite">{message ? copy[message] : busy ? copy.loading : ''}</p>
    {view.action && <form className="k-form" onSubmit={accept}>
      <label>{copy.language}
        <select required disabled={busy} value={language} onChange={event => {
          const value = event.target.value;
          setLanguage(value === 'en' || value === 'zh-HK' ? value : '');
        }}>
          <option value="">{copy.choose}</option>
          <option value="en" lang="en">English</option>
          <option value="zh-HK" lang="zh-HK">繁體中文</option>
        </select>
      </label>
      {view.consentRequired && <label>
        <input type="checkbox" required disabled={busy} checked={consent} onChange={event => setConsent(event.target.checked)} />
        {copy.consent}
      </label>}
      <button className="k-btn primary" disabled={busy} type="submit">
        {view.action === 'updateLanguage' ? copy.updateLanguage : view.interested ? copy.renew : copy.join}
      </button>
    </form>}
    {view.interested && state && <button className="k-btn" type="button" disabled={busy}
      onClick={() => void request({ action: 'withdraw', expectedRevision: state.revision })}>{copy.withdraw}</button>}
    {message === 'unavailable' && !signedOut && <button className="k-btn" type="button" disabled={busy}
      onClick={() => void request()}>{copy.retry}</button>}
  </section>;
}
