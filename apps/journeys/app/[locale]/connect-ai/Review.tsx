'use client';

import {useLayoutEffect, useRef, useState} from 'react';
import type {ProposalReview as ProposalReviewState} from '../../../lib/agent-connect/proposal-review';
import {ProposalReview} from './ProposalReview';
import {translate, type Locale, type Owner, type ProposalPreview} from './preview';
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

export function Review({locale, owner, preview, locked, onContinueTrip}: ReviewProps & {
  preview: ProposalPreview;
  onContinueTrip?: (review: ProposalReviewState) => void;
}) {
  const t = translate(locale);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [preview]);

  return <div className={styles.review}>
    <h3 tabIndex={-1} ref={heading}>{t('Review your draft','審閱草稿')}</h3>
    <ProposalReview locale={locale} preview={preview} locked={locked} actorId={owner?.id ?? null} onContinueTrip={onContinueTrip}/>
  </div>;
}
