'use client';
import Link from 'next/link';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Actor } from '../../lib/auth/actor';
import { subscribeAccountInvalidation } from '../../lib/trips/local-drafts';
import { useApp } from './ui';

type RequestRow = {
  id: string;
  kind: 'export' | 'delete' | 'access' | 'correction';
  scope: 'ai_conversations' | 'creator_content' | 'account';
  note: string;
  status: 'received' | 'in_progress' | 'completed' | 'rejected';
  resolutionNote: string | null;
  createdAt: string;
};

const STATUS_LABEL: Record<RequestRow['status'], [string, string]> = {
  received: ['Received', '已收到'],
  in_progress: ['In progress', '處理中'],
  completed: ['Completed', '已完成'],
  rejected: ['Rejected', '已拒絕'],
};

type Account = Pick<Actor, 'id' | 'roles'>;
type Access = 'checking' | 'ready' | 'ended' | 'unavailable';

function SignIn() {
  const {t, href} = useApp();
  return <section className="k-page">
    <h1>{t('Your data', '你的資料')}</h1>
    <p>{t('Sign in again to access your data.', '請重新登入以存取你的資料。')}</p>
    <Link className="k-btn primary" href={href('sign-in')+'?next='+encodeURIComponent(href('account/data'))}>{t('Sign in', '登入')}</Link>
  </section>;
}

export function DataRights({actor}: {actor: Account | null}) {
  if (!actor || !Array.isArray(actor.roles)) return <SignIn/>;
  const creator = actor.roles.includes('creator');
  return <AccountData key={actor.id+':'+creator} actorId={actor.id} creator={creator}/>;
}

function AccountData({actorId, creator}: {actorId: string; creator: boolean}) {
  const { t } = useApp();
  const [access, setAccess] = useState<Access>('checking');
  const scope = useRef<AbortController | null>(null);
  const ended = useRef(false), running = useRef(false), historyVersion = useRef(0);
  const [requests, setRequests] = useState<RequestRow[] | null>(null);
  const [listError, setListError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [form, setForm] = useState<{ kind: RequestRow['kind']; scope: RequestRow['scope']; note: string }>({
    kind: 'access', scope: 'account', note: '',
  });

  const suspend = useCallback((next: Exclude<Access, 'ready'>) => {
    scope.current?.abort();
    scope.current = null;
    running.current = false;
    setAccess(next);
    setBusy(false);
    setRequests(null);
    setListError(false);
    setConfirmDelete(false);
    setMessage('');
    setError('');
    if (next === 'ended') {
      ended.current = true;
      setForm({kind:'access', scope:'account', note:''});
    }
  }, []);

  const requestData = useCallback(async (path: string, signal: AbortSignal, body?: unknown) => {
    signal.throwIfAborted();
    const response = await fetch(path, {
      cache: 'no-store', signal,
      headers: {'X-Kinnso-Intent-Actor': actorId, ...(body ? {'Content-Type':'application/json'} : {})},
      ...(body ? {method:'POST', body:JSON.stringify(body)} : {}),
    });
    signal.throwIfAborted();
    if (response.status === 401 || response.status === 403) suspend('ended');
    const expectedStatus = body && path === '/api/privacy/requests' ? 201 : 200;
    if (response.status !== expectedStatus) throw Error(response.status === 413 ? 'EXPORT_LIMIT' : 'UNAVAILABLE');
    const payload = await response.json();
    signal.throwIfAborted();
    if (payload?.ok !== true) throw Error('UNAVAILABLE');
    return payload.data;
  }, [actorId, suspend]);

  const verify = useCallback(async (signal: AbortSignal) => {
    const current = await requestData('/api/session', signal);
    signal.throwIfAborted();
    if (current?.id !== actorId || !Array.isArray(current.roles) || current.roles.includes('creator') !== creator) {
      suspend('ended');
      return false;
    }
    return document.visibilityState === 'visible';
  }, [actorId, creator, requestData, suspend]);

  const load = useCallback(async (signal: AbortSignal) => {
    const version = ++historyVersion.current;
    try {
      const data = await requestData('/api/privacy/requests', signal);
      if (signal.aborted || version !== historyVersion.current) return;
      if (!Array.isArray(data?.items)) throw Error('UNAVAILABLE');
      setRequests(data.items);
      setListError(false);
    } catch {
      if (!signal.aborted && version === historyVersion.current) setListError(true);
    }
  }, [requestData]);

  useLayoutEffect(() => {
    const hide = () => { if (!ended.current) suspend('checking'); };
    const check = async () => {
      if (ended.current) return;
      hide();
      if (document.visibilityState !== 'visible') return;
      const controller = new AbortController();
      scope.current = controller;
      const {signal} = controller;
      try {
        if (!await verify(signal) || signal.aborted) return;
        setAccess('ready');
        await load(signal);
      } catch {
        if (!signal.aborted) suspend('unavailable');
      }
    };
    const resume = (event: PageTransitionEvent) => { if (event.persisted) void check(); };
    const off = subscribeAccountInvalidation(next => { if (next !== actorId) suspend('ended'); });
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', resume);
    void check();
    return () => {
      scope.current?.abort();
      off();
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', resume);
    };
  }, [actorId, load, suspend, verify]);

  async function perform(action: (signal: AbortSignal) => Promise<void>, failure: string) {
    const signal = scope.current?.signal;
    if (access !== 'ready' || running.current || !signal || signal.aborted || document.visibilityState !== 'visible') return;
    running.current = true;
    setBusy(true); setMessage(''); setError('');
    try {
      await action(signal);
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error && cause.message === 'EXPORT_LIMIT'
        ? t('This file is too large to download here. Choose Export help below to request a copy.', '檔案過大，未能直接下載。請在下方選擇「匯出協助」申請副本。')
        : failure);
    } finally {
      if (!signal.aborted) {running.current = false; setBusy(false);}
    }
  }

  const exportData = (previous = false) => perform(async signal => {
    const data = await requestData(previous ? '/api/privacy/data?scope=previous-chats' : '/api/privacy/data', signal);
    const valid = previous ? Array.isArray(data?.travel) && Array.isArray(data?.copilot)
      : Array.isArray(data?.guides) && Array.isArray(data?.spaces);
    if (data?.version !== 1 || !valid) throw Error('UNAVAILABLE');
    // Cookie or role changes can race a response even without a channel event.
    if (!await verify(signal) || signal.aborted || document.visibilityState !== 'visible') return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type:'application/json'}));
    const link = document.createElement('a');
    try {
      link.href = url;
      link.download = `kinnso-${previous ? 'previous-chats' : 'export'}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
    } finally {
      link.remove();
      URL.revokeObjectURL(url);
    }
    setMessage(t('Your download has started.', '已開始下載。'));
  }, t('The export could not be generated. Retry.', '匯出未能產生，請重試。'));

  const deleteConversations = () => perform(async signal => {
    await requestData('/api/privacy/data', signal, {scope:'ai_conversations', confirm:true});
    if (signal.aborted) return;
    setMessage(t('Spaces chat deletion completed. Other records and copies may remain as described below.', 'Spaces 對話刪除操作已完成；其他紀錄及副本可能仍按下述安排保留。'));
    setConfirmDelete(false);
    await load(signal);
  }, t('Deletion could not be completed. Retry or use the request form.', '刪除未能完成，請重試或使用申請表格。'));

  const submitRequest = () => perform(async signal => {
    await requestData('/api/privacy/requests', signal, form);
    if (signal.aborted) return;
    setMessage(t('Request recorded. Operations will respond through this page.', '申請已記錄，營運團隊將透過此頁面回覆。'));
    setForm(f => ({...f, note:''}));
    await load(signal);
  }, t('The request could not be recorded. Check the fields and retry.', '申請未能記錄，請檢查欄位後重試。'));

  if (access === 'ended') return <SignIn/>;
  if (access === 'checking') return <p className="k-page" role="status">{t('Checking account…', '正在核對帳戶…')}</p>;
  if (access === 'unavailable') return <section className="k-page">
    <p role="alert">{t('We couldn’t verify your account.', '未能核對你的帳戶。')}</p>
    <button type="button" className="k-btn" onClick={() => window.location.reload()}>{t('Retry', '重試')}</button>
  </section>;

  return (
    <section className="k-page" data-testid="data-rights">
      <h1>{t('Your data', '你的資料')}</h1>
      <p>{t('Export the data listed below, delete your Spaces chats, or request help with other account records.', '匯出下列資料、刪除 Spaces 對話，或就其他帳戶紀錄提出申請。')}</p>

      <section className="k-card" data-testid="data-rights-export">
        <h2>{t('Export Spaces and creator data', '匯出 Spaces 及創作者資料')}</h2>
        <p>{t('Includes your Spaces chats, messages and privacy requests. Creators can also download accessible saved guide drafts, author attestations and guide details, including the slug, city, summary, cover URL and publication date. Request other records, Studio work or published guide content separately.', '包含你的 Spaces 對話、訊息及私隱申請。創作者亦可下載有權存取的攻略草稿、作者聲明及攻略資料，包括網址代稱、城市、摘要、封面網址及發布日期。其他紀錄、Studio 工作及已發布攻略內容須另行申請。')}</p>
        <button type="button" className="k-btn primary" onClick={() => void exportData()} disabled={busy} data-testid="data-rights-export-button">
          {busy ? t('Working…', '處理中…') : t('Download my data', '下載我的資料')}
        </button>
      </section>

      <section className="k-card">
        <h2>{t('Previous Kinnso conversations', '以往的 Kinnso 對話')}</h2>
        <p>{t('Download travel assistant messages saved to this account on the previous site. Active creators can also retrieve unarchived Copilot messages. This file stays separate from Spaces.', '下載此帳戶在舊網站儲存的旅遊助理訊息。有效的創作者帳戶亦可取回未封存的 Copilot 訊息。此檔案與 Spaces 分開儲存。')}</p>
        <button type="button" className="k-btn" onClick={() => void exportData(true)} disabled={busy} data-testid="data-rights-previous-chats">
          {t('Download previous chats', '下載以往對話')}
        </button>
      </section>

      <section className="k-card" data-testid="data-rights-delete">
        <h2>{t('Delete Spaces chats', '刪除 Spaces 對話')}</h2>
        <p>{t('Removes this account’s Spaces, chats and messages, including archived chats. Studio work, other AI records and published guides are excluded. Related processing records and backup or provider copies may remain; use the request form for a wider review.', '刪除此帳戶的 Spaces 空間、對話及訊息，包括已封存對話；不包括 Studio 工作、其他 AI 紀錄及已發布攻略。相關處理紀錄、備份或供應商副本可能仍會保留；如需更全面審核，請使用下方申請表。')}</p>
        {!confirmDelete ? (
          <button type="button" className="k-btn" onClick={() => setConfirmDelete(true)} disabled={busy} data-testid="data-rights-delete-start">
            {t('Delete my Spaces chats', '刪除我的 Spaces 對話')}
          </button>
        ) : (
          <div data-testid="data-rights-delete-confirm">
            <p role="alert">{t('This cannot be undone. Delete this account’s Spaces and their chats and messages?', '此操作無法復原，確定刪除此帳戶的 Spaces 空間及其對話與訊息？')}</p>
            <button type="button" className="k-btn primary" onClick={() => void deleteConversations()} disabled={busy} data-testid="data-rights-delete-confirm-button">
              {busy ? t('Deleting…', '刪除中…') : t('Yes, delete them', '確定刪除')}
            </button>
            <button type="button" className="k-btn" onClick={() => setConfirmDelete(false)} disabled={busy} data-testid="data-rights-delete-cancel">
              {t('Cancel', '取消')}
            </button>
          </div>
        )}
      </section>

      <section className="k-card" data-testid="data-rights-request">
        <h2>{t('Request something else', '提出其他申請')}</h2>
        <form onSubmit={(event) => { event.preventDefault(); void submitRequest(); }} style={{ display: 'grid', gap: '10px' }}>
          <label style={{ display: 'grid', gap: '4px' }}>{t('What do you need?', '你需要什麼？')}
            <select value={form.kind} onChange={(event) => setForm((f) => ({ ...f, kind: event.target.value as typeof f.kind }))} style={{ maxWidth: '22rem' }} data-testid="data-rights-kind">
              <option value="access">{t('Access a copy', '取得副本')}</option>
              <option value="delete">{t('Delete data', '刪除資料')}</option>
              <option value="correction">{t('Correct data', '更正資料')}</option>
              <option value="export">{t('Export help', '匯出協助')}</option>
            </select>
          </label>
          <label style={{ display: 'grid', gap: '4px' }}>{t('Which data?', '哪類資料？')}
            <select value={form.scope} onChange={(event) => setForm((f) => ({ ...f, scope: event.target.value as typeof f.scope }))} style={{ maxWidth: '22rem' }} data-testid="data-rights-scope">
              <option value="account">{t('My account', '我的帳戶')}</option>
              <option value="ai_conversations">{t('AI conversations', 'AI 對話')}</option>
              <option value="creator_content">{t('Creator content', '創作者內容')}</option>
            </select>
          </label>
          <label style={{ display: 'grid', gap: '4px' }}>{t('Details (optional)', '詳情（可選）')}
            <textarea value={form.note} rows={3} maxLength={1000} style={{ width: '100%', maxWidth: '36rem' }} onChange={(event) => setForm((f) => ({ ...f, note: event.target.value }))} data-testid="data-rights-note" />
          </label>
          <button type="submit" className="k-btn primary" disabled={busy} style={{ justifySelf: 'start' }} data-testid="data-rights-submit">
            {busy ? t('Submitting…', '提交中…') : t('Submit request', '提交申請')}
          </button>
        </form>
        {message && <p role="status" data-testid="data-rights-message">{message}</p>}
        {error && <p role="alert" data-testid="data-rights-error">{error}</p>}
      </section>

      <section className="k-card" data-testid="data-rights-history">
        <h2>{t('Your requests', '你的申請')}</h2>
        {requests === null && !listError && <p aria-live="polite">{t('Loading…', '載入中…')}</p>}
        {listError && <p role="alert">{t('Your requests could not be loaded. Retry later.', '申請未能載入，請稍後重試。')}</p>}
        {requests && requests.length === 0 && <p>{t('No requests yet.', '尚未有申請。')}</p>}
        {requests && requests.length > 0 && (
          <ul style={{ listStyle: 'none', padding: 0, display: 'grid', gap: '8px' }}>
            {requests.map((row) => (
              <li key={row.id} style={{ borderTop: '1px solid var(--k-border, #e2e8f0)', paddingTop: '8px' }} data-testid="data-rights-request-row" data-status={row.status}>
                <strong>{row.kind} · {row.scope}</strong> · {t(STATUS_LABEL[row.status][0], STATUS_LABEL[row.status][1])}
                <span className="k-meta" style={{ display: 'block' }}>{new Date(row.createdAt).toLocaleString()}{row.note ? ` · ${row.note}` : ''}</span>
                {row.resolutionNote && <span className="k-meta" style={{ display: 'block' }}>{row.resolutionNote}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="os-note" role="note">{t('Rate limits reset each hour; usage records can remain longer. Exports are generated on request for the listed data. Broader retention and erasure, including backup and provider copies, require a separate review.', '使用配額每小時重設；用量紀錄可能保留更久。匯出檔按要求為上述資料產生。其他保留及刪除安排，包括備份及供應商副本，須另行審核。')}</p>
    </section>
  );
}
