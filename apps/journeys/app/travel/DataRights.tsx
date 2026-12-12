'use client';
import { useCallback, useEffect, useState } from 'react';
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

/** Data rights on this account: download, delete AI conversations, request anything else. */
export function DataRights() {
  const { t } = useApp();
  const [requests, setRequests] = useState<RequestRow[] | null>(null);
  const [listError, setListError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [form, setForm] = useState<{ kind: 'export' | 'delete' | 'access' | 'correction'; scope: 'ai_conversations' | 'creator_content' | 'account'; note: string }>({
    kind: 'access',
    scope: 'account',
    note: '',
  });

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/privacy/requests', { cache: 'no-store' });
      if (!response.ok) { setListError(true); return; }
      const payload = await response.json().catch(() => null);
      if (!payload?.ok || !Array.isArray(payload.data?.items)) { setListError(true); return; }
      setRequests(payload.data.items);
      setListError(false);
    } catch {
      setListError(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const exportData = async () => {
    setBusy(true); setMessage(''); setError('');
    try {
      const response = await fetch('/api/privacy/data', { cache: 'no-store' });
      if (!response.ok) { setError(t('The export could not be generated. Retry.', '匯出未能產生，請重試。')); return; }
      const payload = await response.json().catch(() => null);
      if (!payload?.ok) { setError(t('The export could not be generated. Retry.', '匯出未能產生，請重試。')); return; }
      const blob = new Blob([JSON.stringify(payload.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `kinnso-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setMessage(t('Export downloaded for the Spaces and creator data listed below.', '已下載下列 Spaces 及創作者資料的匯出檔。'));
    } catch {
      setError(t('The export could not be generated. Retry.', '匯出未能產生，請重試。'));
    } finally {
      setBusy(false);
    }
  };

  const deleteConversations = async () => {
    setBusy(true); setMessage(''); setError('');
    try {
      const response = await fetch('/api/privacy/data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'ai_conversations', confirm: true }),
      });
      const payload = await response.json().catch(() => null);
      if (response.status !== 200 || !payload?.ok) {
        setError(t('Deletion could not be completed. Retry or use the request form.', '刪除未能完成，請重試或使用申請表格。'));
        return;
      }
      setMessage(t('Spaces chat deletion completed. Other records and copies may remain as described below.', 'Spaces 對話刪除操作已完成；其他紀錄及副本可能仍按下述安排保留。'));
      setConfirmDelete(false);
      await load();
    } catch {
      setError(t('Deletion could not be completed. Retry or use the request form.', '刪除未能完成，請重試或使用申請表格。'));
    } finally {
      setBusy(false);
    }
  };

  const submitRequest = async () => {
    setBusy(true); setMessage(''); setError('');
    try {
      const response = await fetch('/api/privacy/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const payload = await response.json().catch(() => null);
      if (response.status !== 201 || !payload?.ok) {
        setError(t('The request could not be recorded. Check the fields and retry.', '申請未能記錄，請檢查欄位後重試。'));
        return;
      }
      setMessage(t('Request recorded. Operations will respond through this page.', '申請已記錄，營運團隊將透過此頁面回覆。'));
      setForm((f) => ({ ...f, note: '' }));
      await load();
    } catch {
      setError(t('The request could not be recorded. Check the fields and retry.', '申請未能記錄，請檢查欄位後重試。'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="k-page" data-testid="data-rights">
      <h1>{t('Your data', '你的資料')}</h1>
      <p>{t('Export the data listed below, delete your Spaces chats, or request help with other account records.', '匯出下列資料、刪除 Spaces 對話，或就其他帳戶紀錄提出申請。')}</p>

      <section className="k-card" data-testid="data-rights-export">
        <h2>{t('Export Spaces and creator data', '匯出 Spaces 及創作者資料')}</h2>
        <p>{t('Includes Spaces chats and messages, saved guide drafts, guide metadata, author attestations and privacy requests. Studio work, published guide content and other account records require a separate request.', '包含 Spaces 對話及訊息、已儲存攻略草稿、攻略基本資料、作者聲明及私隱申請。Studio 工作、已發布攻略內容及其他帳戶紀錄須另行申請。')}</p>
        <button type="button" className="k-btn primary" onClick={() => void exportData()} disabled={busy} data-testid="data-rights-export-button">
          {busy ? t('Working…', '處理中…') : t('Download my data', '下載我的資料')}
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
