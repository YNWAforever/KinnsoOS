'use client';

import Link from 'next/link';
import {useCallback, useEffect, useRef, useState} from 'react';
import {uuid} from '../../../../lib/api/validation';
import type {
  SmeHandoffAction, SmeHandoffCode, SmeHandoffInbox, SmeHandoffIssued,
} from '../../../../lib/integrations/smeassistant/handoff-types';
import {subscribeAccountInvalidation} from '../../../../lib/trips/local-drafts';
import {DiscardReceipt, LocalTime, OwnerReceipt, translate, type OwnerLocale} from './OwnerReceipt';
import styles from './handoff.module.css';

export type OwnerCompany = {id: string; name: string};
type Scope = {locale: OwnerLocale; actorId: string; merchantId: string};
type Clock = {date: number; started: number; received: number};
type ServerTime = {earliest: number; latest: number} | null;
type Destination = Pick<SmeHandoffInbox, 'merchantId' | 'companyName'> & {branchId: string | null; branchName: string | null};
type Code = SmeHandoffIssued & {destination: Destination};
const endpoint = '/api/merchant/smeassistant';

export function OwnerAccessMessage({locale, reason, returnPath}: {
  locale: OwnerLocale; reason: 'sign-in' | 'owner-only' | 'unavailable' | 'changed'; returnPath: string;
}) {
  const t = translate(locale);
  return <section className={styles.panel} aria-label={t('Handoff access', '交接權限')} data-testid="sme-owner-denied">
    <p>{reason === 'sign-in' ? t('Sign in with your merchant owner account to continue.', '請以商戶擁有人帳戶登入後繼續。')
      : reason === 'owner-only' ? t('Only an active owner of this company can open its private handoff.', '只有此公司的現任擁有人可以開啟私人交接。')
      : reason === 'changed' ? t('Your session or company access has changed.', '你的登入狀態或公司權限已變更。')
      : t('Company access could not be checked. Try again shortly.', '暫時無法確認公司權限。請稍後再試。')}</p>
    {reason === 'sign-in' ? <Link className={styles.button} href={`/${locale}/sign-in?next=${encodeURIComponent(returnPath)}`}>
      {t('Sign in to continue', '登入後繼續')}
    </Link> : reason !== 'owner-only' && <a className={styles.button} href={returnPath}>
      {t('Reload company access', '重新載入公司權限')}
    </a>}
  </section>;
}

async function api<T>(actorId: string, merchantId: string, signal: AbortSignal, action?: SmeHandoffAction) {
  const started = performance.now();
  const response = await fetch(action ? endpoint : endpoint + '?' + new URLSearchParams({merchantId}), {
    method: action ? 'POST' : 'GET', mode: 'same-origin', credentials: 'same-origin',
    cache: 'no-store', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    headers: {'X-Kinnso-Intent-Actor': actorId, ...(action ? {'Content-Type': 'application/json'} : {})},
    body: action ? JSON.stringify(action) : undefined,
  });
  const received = performance.now();
  const checkLimit = action?.action === 'issue' && response.status === 429;
  const data = response.ok || checkLimit ? await response.json() as {ok?: boolean; data?: T; code?: string} : null;
  const issueLimit = checkLimit && data?.ok === false && data.code === 'CONFLICT';
  const dateHeader = response.headers.get('Date');
  const date = Date.parse(dateHeader ?? '');
  const clock = Number.isFinite(date) && new Date(date).toUTCString() === dateHeader ? {date, started, received} : null;
  return {status: response.status, data: response.ok && data?.ok === true ? data.data : undefined, clock, issueLimit};
}

// The Date header has second precision and was generated during the request.
const serverTimeAt = (clock: Clock | null, frame: number): ServerTime => clock ? {
  earliest: clock.date + Math.max(0, frame - clock.received),
  latest: clock.date + 1000 + Math.max(0, frame - clock.started),
} : null;

function codeStatus(code: SmeHandoffCode, time: ServerTime) {
  if (code.revokedAt) return 'revoked';
  if (code.usedAt) return 'used';
  const expiry = Date.parse(code.expiresAt);
  if (!time || !Number.isFinite(expiry)) return 'unconfirmed';
  if (time.earliest >= expiry) return 'expired';
  return time.latest < expiry ? 'issued' : 'unconfirmed';
}

function isUsableCode(inbox: SmeHandoffInbox, issued: Code, time: ServerTime) {
  const {merchantId, companyName, branchId, branchName} = issued.destination;
  return inbox.enabled && inbox.merchantId === merchantId && inbox.companyName === companyName &&
    (branchId === null || inbox.branches.some(branch => branch.id === branchId && branch.name === branchName)) &&
    inbox.codes.some(code => code.id === issued.id && code.branchId === branchId && code.branchName === branchName &&
      Date.parse(code.expiresAt) === Date.parse(issued.expiresAt) && codeStatus(code, time) === 'issued');
}

const handoffPath = (locale: OwnerLocale, company: string) =>
  `/${locale}/merchant/smeassistant?${new URLSearchParams({company})}`;

export function SmeOwnerHandoff({locale, actorId, merchantId, companies}: Scope & {companies: OwnerCompany[]}) {
  const [selected, setSelected] = useState(merchantId);
  const [denied, setDenied] = useState(false);
  const [companyNames, setCompanyNames] = useState<Record<string, string> | null>({});
  const deny = useCallback(() => setDenied(true), []);
  const maskCompanies = useCallback(() => setCompanyNames(null), []);
  const updateCompanyName = useCallback((id: string, name: string) => {
    setCompanyNames(previous => !previous || previous[id] === name ? previous : {...previous, [id]: name});
  }, []);
  const t = translate(locale);
  if (denied) return <OwnerAccessMessage locale={locale} reason="changed" returnPath={handoffPath(locale, selected)}/>;

  function selectCompany(id: string) {
    if (!companyNames || id === selected || !uuid(id) || !companies.some(company => company.id === id)) return;
    window.history.replaceState(null, '', handoffPath(locale, id));
    setSelected(id);
  }

  return <div className={styles.handoff}>
    {companies.length > 1 && (companyNames ? <label className={styles.field}>
      {t('Your company', '你的公司')}
      <select data-testid="sme-owner-company" value={selected} onChange={event => selectCompany(event.currentTarget.value)}>
        {companies.map(company => <option key={company.id} value={company.id}>{companyNames[company.id] ?? company.name}</option>)}
      </select>
    </label> : <a href={handoffPath(locale, selected)} data-testid="sme-owner-reload-companies">
      {t('Reload company list', '重新載入公司清單')}
    </a>)}
    <CompanyHandoff key={selected} locale={locale} actorId={actorId} merchantId={selected} onDenied={deny}
      onCompanyName={updateCompanyName} onCompanyUncertain={maskCompanies}/>
  </div>;
}

function CompanyHandoff({locale, actorId, merchantId, onDenied, onCompanyName, onCompanyUncertain}: Scope & {
  onDenied: () => void;
  onCompanyName: (id: string, name: string) => void;
  onCompanyUncertain: () => void;
}) {
  const [data, setData] = useState<{inbox: SmeHandoffInbox; clock: Clock | null} | null>(null);
  const [frame, setFrame] = useState(0);
  const [credential, setCredential] = useState<Code | null>(null);
  const [branchId, setBranchId] = useState('');
  const [consent, setConsent] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [writing, setWriting] = useState(false);
  const [readError, setReadError] = useState(false);
  const [writeError, setWriteError] = useState<'limit' | 'unconfirmed' | null>(null);
  const [status, setStatus] = useState<'copied' | 'manual' | 'issued' | 'revoked' | 'reviewed' | 'discarded' | 'hidden' | null>(null);
  const [discardId, setDiscardId] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const foreground = useRef(false);
  const copyVersion = useRef(0);
  const credentialFocus = useRef<HTMLDivElement>(null);
  const codeText = useRef<HTMLElement>(null);
  const inboxTitle = useRef<HTMLHeadingElement>(null);
  const t = translate(locale);

  const clearPrivate = useCallback(() => {
    copyVersion.current++;
    setData(null);
    setCredential(null);
    setDiscardId(null);
    setConsent(null);
  }, []);
  const clearUncertain = useCallback(() => {
    clearPrivate();
    onCompanyUncertain();
  }, [clearPrivate, onCompanyUncertain]);
  const abort = useCallback(() => {
    request.current?.abort();
    request.current = null;
  }, []);
  const active = useCallback((controller: AbortController) =>
    request.current === controller && foreground.current && !document.hidden, []);
  const begin = useCallback(() => {
    if (request.current || !foreground.current || document.hidden) return null;
    const controller = new AbortController();
    request.current = controller;
    return controller;
  }, []);
  const read = useCallback(async (controller: AbortController) => {
    try {
      const result = await api<SmeHandoffInbox>(actorId, merchantId, controller.signal);
      if (!active(controller)) return null;
      const inbox = result.data;
      if ([401, 403, 404].includes(result.status) || (inbox && (inbox.actorId !== actorId || inbox.merchantId !== merchantId))) {
        clearPrivate();
        onDenied();
        return null;
      }
      if (!inbox || typeof inbox.companyName !== 'string' || typeof inbox.enabled !== 'boolean' ||
        !Array.isArray(inbox.branches) || !Array.isArray(inbox.codes) || !Array.isArray(inbox.receipts)) throw Error('inbox');

      const now = performance.now();
      setFrame(now);
      setData({inbox, clock: result.clock});
      onCompanyName(merchantId, inbox.companyName);
      const time = serverTimeAt(result.clock, now);
      setCredential(current => current && isUsableCode(inbox, current, time) ? current : null);
      setDiscardId(current => inbox.receipts.some(receipt => receipt.id === current) ? current : null);
      setBranchId(previous => inbox.branches.some(branch => branch.id === previous) ? previous : '');
      setReadError(false);
      setWriteError(null);
      return {inbox, clock: result.clock};
    } catch {
      if (active(controller)) {
        clearUncertain();
        setStatus(null);
        setReadError(true);
      }
      return null;
    }
  }, [active, actorId, clearPrivate, clearUncertain, merchantId, onCompanyName, onDenied]);

  const load = useCallback(async (clear = true) => {
    const controller = begin();
    if (!controller) return;
    setReading(true);
    if (clear) {
      copyVersion.current++;
      setCredential(null);
      setStatus(null);
      setConsent(null);
    }
    await read(controller);
    if (active(controller)) {
      request.current = null;
      setReading(false);
    }
  }, [active, begin, read]);

  useEffect(() => {
    function hide() {
      foreground.current = false;
      abort();
      clearPrivate();
      setStatus(null);
      setReading(false);
      setWriting(false);
    }
    function visibility() {
      if (document.hidden) hide();
      else if (!foreground.current) {
        foreground.current = true;
        void load();
      }
    }
    const unsubscribe = subscribeAccountInvalidation(next => {
      if (next !== actorId) {
        hide();
        onDenied();
      }
    });
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', visibility);
    visibility();
    const refresh = window.setInterval(() => void load(false), 30_000);
    const tick = window.setInterval(() => setFrame(performance.now()), 1000);
    return () => {
      foreground.current = false;
      abort();
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', visibility);
      window.clearInterval(refresh);
      window.clearInterval(tick);
    };
  }, [abort, actorId, clearPrivate, load, onDenied]);

  useEffect(() => {
    if (credential) credentialFocus.current?.focus();
  }, [credential]);

  const inbox = data?.inbox;
  const clock = data?.clock ?? null;
  const time = serverTimeAt(clock, frame);
  const liveCode = inbox && credential && isUsableCode(inbox, credential, time) ? credential : null;
  useEffect(() => {
    const current = serverTimeAt(clock, performance.now());
    if (!credential || !current) return;
    const delay = Math.max(0, Date.parse(credential.expiresAt) - current.latest);
    const timeout = window.setTimeout(() => setCredential(code => code === credential ? null : code), delay);
    return () => window.clearTimeout(timeout);
  }, [clock, credential]);

  const visibleStatus = !liveCode && (status === 'issued' || status === 'copied' || status === 'manual') ? 'hidden' : status;
  const locked = reading || writing || writeError !== null;
  const activeCode = inbox?.codes.some(code => codeStatus(code, time) === 'issued');
  const branch = inbox?.branches.find(item => item.id === branchId);
  const destination = inbox ? {
    merchantId, companyName: inbox.companyName, branchId: branch?.id ?? null, branchName: branch?.name ?? null,
  } : null;
  const consentScope = destination && JSON.stringify(destination);
  const canIssue = inbox?.enabled && !locked && consent === consentScope && !activeCode && !liveCode;
  const discard = inbox?.receipts.find(receipt => receipt.id === discardId);

  async function command(action: SmeHandoffAction) {
    if (!inbox || locked) return;
    const controller = begin();
    if (!controller) return;
    setWriting(true);
    if (action.action === 'discard') setDiscardId(null);
    setConsent(null);
    setStatus(null);
    if (action.action === 'revoke') {
      copyVersion.current++;
      setCredential(null);
    }
    try {
      const result = await api<SmeHandoffIssued | {id: string}>(actorId, merchantId, controller.signal, action);
      if (!active(controller)) return;
      if (result.status === 401) {
        clearPrivate();
        onDenied();
        return;
      }
      if (result.status === 403) {
        clearUncertain();
        if (await read(controller) && active(controller)) setWriteError('unconfirmed');
        return;
      }
      if (result.issueLimit) {
        clearPrivate();
        setWriteError('limit');
        return;
      }
      const response = result.data;
      if (!response || !uuid(response.id) || (action.action !== 'issue' && response.id !== action.id)) throw Error('action');
      let issued: Code | null = null;
      if (action.action === 'issue') {
        if (!destination || !('code' in response) || typeof response.code !== 'string' ||
          !/^ks1_[A-Za-z0-9_-]{43}$/.test(response.code) || typeof response.expiresAt !== 'string' ||
          !Number.isFinite(Date.parse(response.expiresAt))) throw Error('code');
        issued = {...response, destination};
      }
      const updated = await read(controller);
      if (!updated || !active(controller)) return;
      if (issued) {
        const time = serverTimeAt(updated.clock, performance.now());
        const usable = isUsableCode(updated.inbox, issued, time);
        if (usable) setCredential(issued);
        setStatus(usable ? 'issued' : 'hidden');
      } else {
        if (action.action === 'discard') inboxTitle.current?.focus();
        setStatus(action.action === 'revoke' ? 'revoked' : action.action === 'review' ? 'reviewed' : 'discarded');
      }
    } catch {
      if (active(controller)) {
        clearUncertain();
        setWriteError('unconfirmed');
      }
    } finally {
      if (active(controller)) {
        request.current = null;
        setWriting(false);
      }
    }
  }

  function copyableCode() {
    if (locked || request.current || !foreground.current || document.hidden || !inbox || !credential) return null;
    return isUsableCode(inbox, credential, serverTimeAt(clock, performance.now())) ? credential : null;
  }

  async function copy() {
    const code = copyableCode();
    if (!code) return;
    const version = ++copyVersion.current;
    try {
      await navigator.clipboard.writeText(code.code);
      if (copyVersion.current === version && foreground.current && !document.hidden) setStatus('copied');
    } catch {
      if (copyVersion.current === version && foreground.current && !document.hidden && codeText.current) {
        setStatus('manual');
        codeText.current.focus();
      }
    }
  }

  const message = {
    copied: t('Code copied. Paste it in SMEassistant.', '已複製代碼，請貼到 SMEassistant。'),
    manual: t('Copy did not work. Select and copy the code before leaving this tab.', '未能自動複製。請在離開此分頁前選取並複製代碼。'),
    issued: t('Code ready to copy.', '代碼已可複製。'),
    hidden: t('The code is no longer available to copy. Check its status below.', '代碼已不可複製，請查看下方狀態。'),
    revoked: t('Code revoked.', '已撤銷代碼。'),
    reviewed: t('Snapshot kept as a private reference.', '已保留快照作私人參考。'),
    discarded: t('Snapshot discarded.', '已捨棄快照。'),
  };
  const labels = {
    issued: t('Issued', '已建立'), used: t('Used', '已使用'), revoked: t('Revoked', '已撤銷'), expired: t('Expired', '已到期'),
    unconfirmed: t('Expiry unconfirmed', '到期狀態未明'),
  };

  return <>
    <div className={styles.toolbar}>
      {inbox && <p data-testid="sme-owner-recipient">{t('Recipient company', '接收公司')} · <strong>{inbox.companyName}</strong></p>}
      <button type="button" disabled={reading || writing} data-testid="sme-owner-refresh" onClick={() => void load()}>
        {t('Refresh handoff', '重新載入交接紀錄')}
      </button>
    </div>
    {reading && <p role="status">{t('Checking current company access…', '正在確認目前公司權限…')}</p>}
    {readError && <p role="alert" className={styles.error} data-testid="sme-owner-read-error">
      {t('Could not load the handoff. Refresh to check the latest status.', '未能載入交接紀錄。請重新載入以查看最新狀態。')}
    </p>}
    {writeError && <p role="alert" className={styles.error} data-testid="sme-owner-write-error">
      {writeError === 'limit'
        ? t('The code limit was reached. Refresh to use or revoke an active code, or try again later.',
          '已達代碼數量上限。請重新載入以使用或撤銷有效代碼，或稍後再試。')
        : t('Could not confirm the action. Refresh to check its status before trying again.', '未能確認操作結果。請重新載入並查看狀態後再試。')}
    </p>}
    <div role="status">{visibleStatus && message[visibleStatus]}</div>
    {inbox && <div className={styles.columns}>
      <section className={styles.panel} aria-labelledby="sme-owner-send-title">
        <h2 id="sme-owner-send-title">{t('Receive one snapshot', '接收一次私人快照')}</h2>
        <ol>
          <li>{t('Create and copy a one-time code. It expires in 15 minutes.', '建立並複製一次性代碼，代碼在 15 分鐘後到期。')}</li>
          <li>{t('In', '在')} <a href="https://smeassistant.vercel.app" target="_blank" rel="noopener noreferrer"
            aria-label={t('SMEassistant (opens in a new tab)', 'SMEassistant（在新分頁開啟）')}>SMEassistant</a>{' '}
            {t('open Business → Integrations. Paste the code, check the recipient, and choose what to send.',
              '開啟「商戶 → 整合」（Business → Integrations）。貼上代碼、核對接收方，然後選擇要傳送的資料。')}
          </li>
          <li>{t('Return here and refresh to review the private snapshot.', '返回此頁並重新載入，即可檢視私人快照。')}</li>
        </ol>
        <p className={styles.note}>{t('Only current company owners can see this snapshot. The transfer keeps a private reference only. It creates no account link, publication, booking, order or payment.',
          '只有現任公司擁有人可以查看此快照。交接只供私人參考，不會連結帳戶、發布內容、建立預訂、訂單或付款。')}</p>
        {inbox.enabled ? <form className={styles.stack} onSubmit={event => {
          event.preventDefault();
          if (canIssue && destination) void command({action: 'issue', merchantId, branchId: destination.branchId});
        }}>
          {inbox.branches.length > 0 && <label className={styles.field}>
            {t('Recipient branch (optional)', '接收分店（選填）')}
            <select data-testid="sme-owner-branch" value={branch?.id ?? ''} disabled={locked} onChange={event => {
              copyVersion.current++;
              setBranchId(event.currentTarget.value);
              setConsent(null);
              setCredential(null);
              setStatus(null);
            }}>
              <option value="">{t('Company only', '僅限公司')}</option>
              {inbox.branches.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>}
          <p className={styles.destination}>{inbox.companyName} · {branch?.name ?? t('Company only', '僅限公司')}</p>
          <label className={styles.consent}>
            <input type="checkbox" data-testid="sme-owner-consent" checked={consent === consentScope} disabled={locked || activeCode}
              onChange={event => setConsent(event.currentTarget.checked ? consentScope : null)}/>
            <span>{t('I agree to receive one private venue snapshot for this recipient. It may include one offer.',
              '我同意為上述接收方接收一次私人地點快照，當中可包含一項優惠。')}</span>
          </label>
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} data-testid="sme-owner-issue" disabled={!canIssue}>
              {t('Create one-time code', '建立一次性代碼')}
            </button>
          </div>
          {activeCode && <p>{t('Use or revoke the active code before creating another.', '請先使用或撤銷現有代碼，再建立新代碼。')}</p>}
        </form> : <p role="status">{t('Code creation is currently unavailable.', '目前無法建立代碼。')}</p>}
        {liveCode && <div ref={credentialFocus} tabIndex={-1} className={styles.credential} data-testid="sme-owner-credential"
          onCopy={event => {if (!copyableCode()) event.preventDefault();}}>
          <p>{t('Copy before leaving this tab. The code is shown once.', '請在離開此分頁前複製。代碼只會顯示一次。')}</p>
          <code dir="ltr" ref={codeText} tabIndex={0}
            onFocus={event => {if (copyableCode()) window.getSelection()?.selectAllChildren(event.currentTarget);}}>{liveCode.code}</code>
          <button type="button" className={styles.primary} data-testid="sme-owner-copy" disabled={locked} onClick={() => void copy()}>
            {t('Copy code', '複製代碼')}
          </button>
        </div>}
        <h3>{t('Code activity', '代碼紀錄')}</h3>
        {inbox.codes.length ? <ul className={styles.codes}>
          {inbox.codes.map(code => {
            const state = codeStatus(code, time);
            return <li key={code.id}>
              <strong>{labels[state]} · {code.branchName ?? t('Company only', '僅限公司')}</strong>
              <p>{t('Expires', '到期時間')} · <LocalTime locale={locale} value={code.expiresAt}/></p>
              {(state === 'issued' || state === 'unconfirmed') && <button type="button" data-testid="sme-owner-revoke" disabled={locked}
                onClick={() => void command({action: 'revoke', merchantId, id: code.id})}>
                {t('Revoke code', '撤銷代碼')}
              </button>}
            </li>;
          })}
        </ul> : <p>{t('No codes issued.', '未有建立代碼。')}</p>}
      </section>
      <section className={styles.panel} aria-labelledby="sme-owner-inbox-title">
        <h2 id="sme-owner-inbox-title" ref={inboxTitle} tabIndex={-1}>{t('Private handoff inbox', '私人交接紀錄')}</h2>
        {inbox.receipts.length === 0 ? <p data-testid="sme-owner-empty">
          {t('No snapshots received for this company.', '此公司尚未收到快照。')}
        </p> : inbox.receipts.map(receipt => <OwnerReceipt key={receipt.id} receipt={receipt} locale={locale} serverNow={time?.latest ?? null}
          locked={locked} onReview={() => {
            inboxTitle.current?.focus();
            void command({action: 'review', merchantId, id: receipt.id});
          }} onDiscard={() => setDiscardId(receipt.id)}/>)}
      </section>
    </div>}
    {discard && <DiscardReceipt receipt={discard} locale={locale} locked={locked} onCancel={() => setDiscardId(null)}
      onConfirm={() => void command({action: 'discard', merchantId, id: discard.id})}/>}
  </>;
}
