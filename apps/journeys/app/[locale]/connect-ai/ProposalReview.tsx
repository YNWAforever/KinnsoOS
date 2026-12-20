'use client';

import {useCallback, useEffect, useId, useRef, useState} from 'react';
import {useRouter} from 'next/navigation';
import {proposalPlanHref,stageProposalHandoff} from '../../../lib/agent-connect/proposal-handoff';
import {
  proposalReviewDigest,
  type ProposalPlaceChoice,
  type ProposalReview as ProposalReviewState,
} from '../../../lib/agent-connect/proposal-review';
import {Icon} from '../../travel/ui';
import {PlaceChoice} from './PlaceChoice';
import {translate, type Locale, type ProposalPreview} from './preview';
import styles from './connect.module.css';

type Props = {
  locale: Locale;
  preview: ProposalPreview;
  locked?: boolean;
  actorId?: string | null;
  onContinueTrip?: (review: ProposalReviewState) => void;
};

export function ProposalReview({locale, preview, locked = false, actorId = null, onContinueTrip}: Props) {
  const t = translate(locale);
  const router = useRouter();
  const headingId = useId();
  const [review, setReview] = useState<ProposalReviewState>(preview.review);
  const [confirmedDigest, setConfirmedDigest] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const creation = useRef<{guideId: string; requestId: string; pending: boolean} | null>(null);
  const pendingConfirmations = useRef<Set<number>>(new Set());
  const [pendingConfirmationCount, setPendingConfirmationCount] = useState(0);
  const lastDraft = useRef(preview.review.draft);
  const draft = preview.review.draft;
  const digest = proposalReviewDigest(review);
  const confirmed = review.draft === draft && confirmedDigest === digest;
  const guideLocked = draft.kind === 'guide' && (locked || !actorId || creating);

  useEffect(() => {
    pendingConfirmations.current.clear();
    setPendingConfirmationCount(0);
    setCreating(false);
    setCreateError('');
    setConfirmedDigest(null);
    return () => { creation.current = null; };
  }, [draft, actorId]);

  useEffect(() => {
    if (lastDraft.current === draft) return;
    lastDraft.current = draft;
    setReview(current => ({
      draft,
      associations: [],
      revision: Math.max(current.revision + 1, preview.review.revision),
    }));
  }, [draft, preview.review.revision]);

  const markConfirming = useCallback((stopIndex: number, confirming: boolean) => {
    if (confirming) pendingConfirmations.current.add(stopIndex);
    else pendingConfirmations.current.delete(stopIndex);
    setPendingConfirmationCount(pendingConfirmations.current.size);
  }, []);

  function changeAssociation(stopIndex: number, choice: ProposalPlaceChoice | null) {
    if (creation.current?.pending) return;
    pendingConfirmations.current.clear();
    setPendingConfirmationCount(0);
    setCreateError('');
    setConfirmedDigest(null);
    setReview(current => {
      const associations = current.associations.filter(item => item.stopIndex !== stopIndex);
      if (choice) associations.push({...choice, stopIndex, placeId: choice.placeId.toLowerCase()});
      associations.sort((left, right) => left.stopIndex - right.stopIndex);
      return {draft: current.draft, associations, revision: current.revision + 1};
    });
  }

  async function createGuide() {
    if (draft.kind !== 'guide' || !actorId || guideLocked || !confirmed ||
        pendingConfirmations.current.size || creation.current?.pending) return;
    const intent = creation.current ??= {guideId: crypto.randomUUID(), requestId: crypto.randomUUID(), pending: false};
    intent.pending = true;
    setCreating(true);
    setCreateError('');
    try {
      const response = await fetch('/api/creator/guide-proposals', {
        method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
        headers: {'Content-Type': 'application/json', 'Accept-Language': locale, 'X-Kinnso-Intent-Actor': actorId},
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          guideId: intent.guideId, requestId: intent.requestId, draft,
          associations: review.associations.map(({stopIndex, placeId}) => ({stopIndex, placeId})),
        }),
      });
      const result = await response.json();
      if (creation.current !== intent) return;
      if (response.ok && result?.ok === true && result.data?.id === intent.guideId) {
        router.push('/' + locale + '/studio/guides/' + intent.guideId + '/edit');
        return;
      }
      if (response.status === 401 || response.status === 403) {
        setCreateError(t('Sign in with the same active creator account and reopen this proposal.',
          '請使用原本的有效創作者帳戶登入，然後重新開啟此提案。'));
      } else if (response.status === 400) {
        setCreateError(t('Check the proposal and remove or reselect unavailable Places.',
          '請核對提案，並移除或重新選擇已失效的地點。'));
      } else if (response.status === 409) {
        setCreateError(t('Check your guides for an earlier save before continuing.',
          '請先到你的攻略查看之前儲存的草稿。'));
      } else {
        throw Error('unconfirmed');
      }
    } catch {
      if (creation.current !== intent) return;
      setCreateError(t('Could not confirm the save. Retry here to check the same draft.',
        '未能確認儲存結果。請在此重試，核對同一份草稿。'));
    }
    intent.pending = false;
    setCreating(false);
  }

  function continueTrip(event?: {button?: number; metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean; altKey?: boolean; defaultPrevented?: boolean; preventDefault: () => void}) {
    if (review.draft.kind !== 'trip' || !confirmed || pendingConfirmations.current.size) {
      event?.preventDefault();
      return;
    }
    if (event && (event.defaultPrevented || (event.button ?? 0) !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event?.preventDefault();
    const next = {
      draft: review.draft,
      associations: review.associations.map(choice => ({...choice})),
      revision: review.revision,
    };
    stageProposalHandoff(next, {actorId, kind: 'trip'});
    onContinueTrip?.(next);
    router.replace(proposalPlanHref(locale));
  }

  return <section className={styles.proposalReview} data-testid="agent-preview" aria-labelledby={headingId}>
    <article className={styles.proposalSummary} data-testid="proposal-summary">
      <p className={styles.proposalKind}>{preview.kindLabel}</p>
      <h4 id={headingId}><bdi dir="auto">{preview.title}</bdi></h4>
      <p className={styles.proposalCity}><Icon name="pin" size={17}/><bdi dir="auto">{preview.city}</bdi></p>
      <p><bdi dir="auto">{preview.summary}</bdi></p>
    </article>
    <ol className={styles.stopList}>
      {preview.stops.map(stop => <li key={stop.index}>
        <article className={styles.stopCard} data-testid="proposal-stop" data-stop-index={stop.index}>
          <div className={styles.stopHeading}>
            <span className={styles.stopNumber}>{stop.number}</span>
            <h5><bdi dir="auto">{stop.name}</bdi></h5>
          </div>
          <p className={styles.stopNote}><bdi dir="auto">{stop.note}</bdi></p>
          {stop.sourceUrl && <p className={styles.reference}>
            <a href={stop.sourceUrl} target="_blank" rel="noopener noreferrer">
              <Icon name="external" size={16}/>
              {t('Unverified assistant reference','未經核實的助手參考')}
            </a>
          </p>}
          <PlaceChoice locale={locale} stopIndex={stop.index} stopName={stop.name}
            association={review.associations.find(choice => choice.stopIndex === stop.index)}
            revision={review.revision} disabled={guideLocked} onAssociation={changeAssociation}
            onConfirmingChange={markConfirming}/>
        </article>
      </li>)}
    </ol>
    <div className={styles.proposalActions}>
      <label className={styles.check}>
        <input type="checkbox" data-testid="agent-confirm" checked={confirmed} disabled={guideLocked}
          onChange={event => setConfirmedDigest(event.target.checked ? digest : null)}/>
        <span>{t('I reviewed this version.','我已審閱這個版本。')}</span>
      </label>
      {pendingConfirmationCount > 0 && <p role="status">{t('Wait for the Place confirmation to finish before continuing.',
        '請等待地點確認完成後再繼續。')}</p>}
      {review.draft.kind === 'trip' && <a href={proposalPlanHref(locale)} className={styles.primary}
        data-testid="agent-handoff" aria-disabled={!confirmed || pendingConfirmationCount > 0}
        tabIndex={confirmed && pendingConfirmationCount === 0 ? undefined : -1} onClick={continueTrip}>
        {t('Continue to trip planner','繼續前往行程規劃')}
        <Icon name="arrow" size={17}/>
      </a>}
      {draft.kind === 'guide' && actorId && <button type="button" className={styles.primary}
        data-testid="agent-create-guide" disabled={guideLocked || !confirmed || pendingConfirmationCount > 0} onClick={createGuide}>
        {creating ? t('Creating private draft…','正在建立私人草稿…') :
          t('Create private guide draft','建立私人攻略草稿')}
      </button>}
      {createError && <p role="alert">{createError}</p>}
    </div>
  </section>;
}
