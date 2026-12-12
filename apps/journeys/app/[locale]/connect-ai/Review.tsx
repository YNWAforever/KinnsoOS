'use client';

import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useLayoutEffect, useRef, useState} from 'react';
import {Icon} from '../../travel/ui';
import {stageGuestQuestion} from '../../../lib/studio/guest-draft';
import {translate, type Locale, type Owner, type Preview} from './preview';
import styles from './connect.module.css';

export type ReviewProps = {
  locale: Locale;
  owner: Owner | null;
  locked?: boolean;
  verify: (creator: boolean) => Promise<boolean>;
};

export function Copy({value, label, locale}: {value:string; label:string; locale:Locale}) {
  const [status, setStatus] = useState('');
  const t = translate(locale);
  return <>
    <button className={styles.secondary} onClick={async () => {
      try { await navigator.clipboard.writeText(value); setStatus(t('Copied','已複製')); }
      catch { setStatus(t('Select the text and copy it manually.','請選取文字並手動複製。')); }
    }}>{label}</button>
    {status && <span role="status">{status}</span>}
  </>;
}

export function message(error: unknown, locale: Locale) {
  const t = translate(locale);
  switch (error instanceof Error && error.message) {
    case 'session': return t('Could not verify your account. Please try again.','未能核對帳戶，請再試。');
    case 'creator': return t('Guide drafts require an active creator account.','只有有效的創作者帳戶才可匯入攻略草稿。');
    case 'agent_draft_preview_too_long': return t('Shorten the draft to fit 8,000 characters in Studio.','請縮短草稿，Studio 預覽上限為 8,000 個字元。');
    case 'too_large': return t('Choose a JSON file or text up to 64 KB.','請使用不超過 64 KB 的 JSON 檔案或文字。');
    default: return t('Check the JSON against the example, including stops and Kinnso source links.','請按範例檢查 JSON 格式、各站資料及 Kinnso 來源連結。');
  }
}

export function Review({locale, owner, verify, preview, signIn, locked}: ReviewProps & {preview:Preview; signIn?:string}) {
  const t = translate(locale);
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const current = useRef(false);
  useLayoutEffect(() => {
    current.current = true;
    heading.current?.focus();
    return () => { current.current = false; };
  }, [preview]);

  async function handoff() {
    if (!owner || !confirmed || busy || locked || preview.tooLong) return;
    setBusy(true);
    try {
      if (!await verify(preview.templateId === 'C1') || !current.current) return;
      stageGuestQuestion(preview.text, {actorId:owner.id,templateId:preview.templateId});
      router.push('/' + locale + '/workroom?template=' + preview.templateId);
    } catch (reason) {
      setError(message(reason instanceof Error && reason.message === 'creator' ? reason : Error('session'), locale));
    } finally { setBusy(false); }
  }

  return <div className={styles.review}>
    <h3 tabIndex={-1} ref={heading}>{t('Review your draft','審閱草稿')}</h3>
    <pre data-testid="agent-preview">{preview.text}</pre>
    {preview.tooLong ? <p role="status">{t(
      'This draft exceeds Studio’s 8,000-character limit. Ask your assistant to send a shorter replacement with fewer stops or shorter notes.',
      '這份草稿超過 Studio 的 8,000 個字元上限。請要求助手減少行程站數或縮短備註，再傳送較短的版本。')}</p> : <>
      <p>{t('Check each place and source. Studio opens with this text. Saving or publishing requires another step.',
        '請核對每個地點及來源。Studio 會填入以上文字，你仍須另行確認才會儲存或發佈。')}</p>
      {owner ? <>
        <label className={styles.check}><input type="checkbox" data-testid="agent-confirm" checked={confirmed} disabled={busy || locked}
          onChange={e=>setConfirmed(e.target.checked)}/>{t('I reviewed this version.','我已審閱這個版本。')}</label>
        <button className={styles.primary} data-testid="agent-handoff" disabled={!confirmed || busy || locked}
          onClick={handoff}>{t('Open in Studio','在 Studio 開啟')}<Icon name="arrow" size={17}/></button>
      </> : signIn && <Link className={styles.primary} href={signIn}>{t('Sign in and re-open your draft','登入後重新開啟草稿')}</Link>}
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
