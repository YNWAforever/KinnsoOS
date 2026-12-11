'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  ATTESTATION_STATEMENT_MAX,
  ATTESTATION_STATEMENT_MIN,
  type AttestationRightsBasis,
} from '../../lib/content-honesty/contracts';
import { useApp } from './ui';

type DraftAttestationProps = {
  guideId: string;
  draftRevision: number;
  onAttested: (recorded: boolean) => void;
};

type Feedback = { reason: 'validation' | 'conflict' | 'source' | 'access' | 'not-found' | 'unavailable'; text: string };

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function countOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 ? value : null;
}

export function DraftAttestation({ guideId, draftRevision, onAttested }: DraftAttestationProps) {
  const { t } = useApp();
  const headingId = useId();
  const onAttestedRef = useRef(onAttested);
  onAttestedRef.current = onAttested;
  const [loaded, setLoaded] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const [rightsBasis, setRightsBasis] = useState<AttestationRightsBasis | ''>('');
  const [statement, setStatement] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Feedback | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    setLoaded(false);
    setRecorded(false);
    onAttestedRef.current(false);
    if (typeof fetch !== 'function') { setLoaded(true); return () => { active = false; }; }
    void (async () => {
      try {
        const response = await fetch(`/api/creator/guides/${encodeURIComponent(guideId)}/honesty`, {
          cache: 'no-store', headers: { Accept: 'application/json' },
        });
        if (!active) return;
        if (!response.ok) { setLoaded(true); return; }
        const payload: unknown = await response.json().catch(() => null);
        if (!active) return;
        const data = recordOf(recordOf(payload)?.data);
        const attestation = recordOf(data?.draftAttestation);
        const matches = countOf(attestation?.draftRevision) === draftRevision;
        setRecorded(matches);
        onAttestedRef.current(matches);
      } catch {
        // The publication RPC still enforces the attestation; the form remains available.
      } finally {
        if (active) setLoaded(true);
      }
    })();
    return () => { active = false; };
  }, [guideId, draftRevision]);

  const statementLength = [...statement.trim()].length;
  const statementInvalid = statementLength < ATTESTATION_STATEMENT_MIN || statementLength > ATTESTATION_STATEMENT_MAX;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (rightsBasis !== 'original' && rightsBasis !== 'licensed') {
      setError({ reason: 'validation', text: t('Choose the rights basis. Nothing was sent.', '請選擇權利依據；未有送出。') });
      return;
    }
    if (statementInvalid) {
      setError({ reason: 'validation', text: t(`The statement must be ${ATTESTATION_STATEMENT_MIN}–${ATTESTATION_STATEMENT_MAX} characters. Nothing was sent.`, `聲明須為 ${ATTESTATION_STATEMENT_MIN}–${ATTESTATION_STATEMENT_MAX} 字元；未有送出。`) });
      return;
    }
    setBusy(true); setError(null); setMessage('');
    try {
      const response = await fetch(`/api/creator/guides/${encodeURIComponent(guideId)}/draft-attest`, {
        method: 'POST', cache: 'no-store',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: draftRevision, rightsBasis, statement }),
      });
      if (!response.ok) {
        if (response.status === 422) setError({ reason: 'source', text: t('Licensed content needs at least one source. Add it under Sources below, then attest again.', '授權內容須至少有一個來源。請在下方「來源」加入後再作聲明。') });
        else if (response.status === 409) setError({ reason: 'conflict', text: t('This draft or attestation changed. Reload before retrying; nothing new was recorded.', '此草稿或聲明已改變。請重新載入後再試；未有記錄新聲明。') });
        else if (response.status === 403) setError({ reason: 'access', text: t('Creator access is required to attest this draft.', '須有創作者權限方可為此草稿作聲明。') });
        else if (response.status === 404) setError({ reason: 'not-found', text: t('The saved draft was not found. Reload the editor.', '找不到已保存草稿，請重新載入編輯器。') });
        else if (response.status === 400) setError({ reason: 'validation', text: t('The attestation was rejected as invalid. Nothing was recorded.', '聲明未獲接受；未有記錄。') });
        else setError({ reason: 'unavailable', text: t('The attestation was not confirmed. Do not assume it was recorded; retry the same submission.', '未能確認聲明；請勿假定已記錄，請重試同一提交。') });
        return;
      }
      const payload: unknown = await response.json().catch(() => null);
      const data = recordOf(recordOf(payload)?.data);
      if (countOf(data?.draftRevision) !== draftRevision) {
        setError({ reason: 'unavailable', text: t('The server accepted the request, but the receipt could not be confirmed. Reload before relying on it.', '伺服器已接受請求，但未能確認收據。請重新載入後再作依賴。') });
        return;
      }
      setRecorded(true);
      onAttested(true);
      setMessage(t('Rights attestation recorded for this saved draft.', '已為此已保存草稿記錄作者權利聲明。'));
    } catch {
      setError({ reason: 'unavailable', text: t('The attestation was not confirmed. Do not assume it was recorded; retry the same submission.', '未能確認聲明；請勿假定已記錄，請重試同一提交。') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section data-testid="draft-attestation" aria-labelledby={headingId} style={{ marginTop: 12 }}>
      <h3 id={headingId} style={{ marginBottom: 4 }}>{t('Rights attestation', '作者權利聲明')}</h3>
      {!loaded && <p className="k-meta" role="status">{t('Checking this draft’s attestation…', '正在檢查此草稿的聲明…')}</p>}
      {loaded && recorded ? (
        <p className="k-meta" data-testid="draft-attestation-recorded">{message || t('Rights attestation recorded for this saved draft.', '已為此已保存草稿記錄作者權利聲明。')}</p>
      ) : loaded && (
        <form className="k-form" onSubmit={submit}>
          <p className="k-meta" style={{ marginTop: 0 }}>{t('Required before this draft can be published. Editing and saving needs a new attestation.', '發布此草稿前必須聲明。修改並保存後須重新聲明。')}</p>
          <label>{t('Rights basis', '權利依據')}
            <select data-testid="draft-attestation-rights" value={rightsBasis} onChange={event => setRightsBasis(event.target.value === 'original' || event.target.value === 'licensed' ? event.target.value : '')}>
              <option value="">{t('Select a rights basis', '請選擇權利依據')}</option>
              <option value="original">{t('I am the author of original content', '我是原創內容的作者')}</option>
              <option value="licensed">{t('I hold a licence for this content', '我持有此內容的授權')}</option>
            </select>
          </label>
          <label>{t('Attestation statement', '聲明內容')}
            <textarea data-testid="draft-attestation-statement" value={statement} maxLength={ATTESTATION_STATEMENT_MAX} onChange={event => setStatement(event.target.value)} placeholder={t('Describe the content you wrote or licensed for this draft.', '說明此草稿中由你撰寫或獲授權的內容。')}/>
          </label>
          <p className="k-meta" data-testid="draft-attestation-count" data-insufficient={statementInvalid ? 'true' : 'false'} style={{ margin: 0 }}>{t(`${statementLength} / ${ATTESTATION_STATEMENT_MAX} characters · minimum ${ATTESTATION_STATEMENT_MIN}`, `${statementLength} / ${ATTESTATION_STATEMENT_MAX} 字元 · 最少 ${ATTESTATION_STATEMENT_MIN}`)}</p>
          {rightsBasis === 'licensed' && <p className="k-meta" style={{ margin: 0 }}>{t('Licensed content needs at least one source under Sources below.', '授權內容須在下方「來源」至少加入一個來源。')}</p>}
          {error && <p role="alert" data-testid="draft-attestation-error" data-reason={error.reason} style={{ color: '#8a1f11', margin: 0 }}>{error.text}</p>}
          <button type="submit" className="k-btn" data-testid="draft-attestation-submit" disabled={busy}>{busy ? t('Recording attestation…', '正在記錄聲明…') : t('Record attestation', '記錄作者聲明')}</button>
        </form>
      )}
    </section>
  );
}
