import {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {uuid} from '../../lib/api/validation';
import type {DraftPayload, GuideDraft} from '../../lib/creators/contracts';
import type {publicationReadiness} from '../../lib/creators/editor-operations';
import {buildPrivatePreparation, type CompletionStop, type PrivatePreparation} from '../../lib/guide-completion/checklist';
import {
  readCompletion, readDraftAttestation, readProposalImport, saveCompletion, type CompletionWrite, type ProposalImport,
} from '../../lib/guide-completion/client';
import {
  isValidEvidenceUrl, parseCompletionWrite, type GuideCompletionSheet, type GuideEvidenceItem,
} from '../../lib/guide-completion/contracts';
import {sameValue} from '../../lib/studio/contracts';
import {subscribeAccountInvalidation} from '../../lib/trips/local-drafts';
import {EvidenceItemForm, EvidenceLink, useEvidenceLabels, type EvidenceDraft} from './EvidenceItemForm';
import {useApp} from './ui';

export type GuideCompletionProps = {
  guideId: string;
  actorId: string;
  revision: number;
  attestationRefresh?: number;
  dirty: boolean;
  guideStatus: GuideDraft['status'];
  payload: DraftPayload;
  savedStopIds: readonly string[];
  fieldPrefix: string;
  readiness: ReturnType<typeof publicationReadiness>;
  requirements: ReactNode;
  verification: ReactNode;
  onUnsavedChange?: (dirty: boolean) => void;
};

function currentStops(payload: DraftPayload, savedStopIds: readonly string[]): CompletionStop[] {
  const confirmed = new Set(savedStopIds.filter(uuid).map(id => id.toLowerCase()));
  const seen = new Set<string>();
  for (const day of payload.content.days) {
    for (const stop of day.stops) {
      if (!uuid(stop.walkStopId)) continue;
      const id = stop.walkStopId.toLowerCase();
      if (seen.has(id)) confirmed.delete(id);
      seen.add(id);
    }
  }
  return payload.content.days.flatMap((day, dayIndex) => day.stops.map((stop, stopIndex) => {
    const id = uuid(stop.walkStopId) && stop.walkStopId.toLowerCase();
    return {
      stopId: id && confirmed.has(id) ? id : null, dayIndex, stopIndex,
      title: stop.title, description: stop.description, placeId: stop.placeId,
    };
  }));
}

export function GuideCompletion(props: GuideCompletionProps) {
  if (!uuid(props.guideId) || !uuid(props.actorId) || !Number.isSafeInteger(props.revision) || props.revision < 1) return null;
  return <CompletionWorkspace key={props.actorId + ':' + props.guideId} {...props}/>;
}

function SavedRights({guideId, actorId, revision, onDenied}: Pick<GuideCompletionProps, 'guideId' | 'actorId' | 'revision'> &
  {onDenied: () => void}) {
  const {t} = useApp();
  const [status, setStatus] = useState<'loading' | 'recorded' | 'missing' | 'unknown'>('loading');
  useEffect(() => {
    if (status !== 'loading') return;
    let active = true;
    void readDraftAttestation(guideId, actorId, revision).then(result => {
      if (!active) return;
      if (result.kind === 'denied') return onDenied();
      setStatus(result.kind !== 'ready' ? 'unknown' : result.data ? 'recorded' : 'missing');
    });
    return () => { active = false; };
  }, [guideId, actorId, revision, status, onDenied]);
  return <p aria-live="polite">
    {t(`Saved draft revision ${revision}`, `已儲存草稿第 ${revision} 版`)} · {
      status === 'loading' ? t('Checking rights attestation…', '正在核對權利聲明…')
      : status === 'recorded' ? t('Rights attestation recorded', '已記錄權利聲明')
      : status === 'missing' ? t('Rights attestation missing', '尚未記錄權利聲明')
      : t('Rights attestation unknown', '權利聲明狀態未知')}
    {status === 'unknown' && <button type="button" className="k-btn" onClick={() => setStatus('loading')}>
      {t('Retry rights check', '重新核對權利聲明')}
    </button>}
  </p>;
}

function CompletionWorkspace({guideId, actorId, revision, attestationRefresh, dirty, guideStatus, payload, savedStopIds, fieldPrefix,
  readiness, requirements, verification, onUnsavedChange}: GuideCompletionProps) {
  const {t} = useApp();
  const [denied, setDenied] = useState(false);
  const invalidate = useCallback(() => setDenied(true), []);
  useEffect(() => subscribeAccountInvalidation(next => {
    if (next !== actorId) invalidate();
  }), [actorId, invalidate]);
  if (denied) return <p role="alert">{t('Access changed. Reload the guide to continue.', '存取權已更改，請重新載入攻略。')}</p>;
  return <section id="guide-completion" tabIndex={-1} aria-labelledby="guide-completion-heading" className="k-card"
    style={{overflowWrap: 'anywhere', minWidth: 0, borderBlock: '1px solid var(--k-line)', paddingBlock: 16}}>
    <h2 id="guide-completion-heading">{t('Guide completion', '攻略完成檢查')}</h2>
    <p>{t('Only you can see your private evidence. Keep other people’s personal information and material you may not store out of these notes.',
      '私人資料只供你查看。請勿記錄他人的個人資料或你無權保存的材料。')}</p>
    <p>{t('These are your own claims. Kinnso does not verify them or add them to public content or Sources.',
      '這些資料由你自行聲明，Kinnso 未有核實，也不會加入公開內容或「來源」。')}</p>
    <h3 id={fieldPrefix + '-readiness'}>{t('Before publishing', '發布前檢查')}</h3>
    <p>{guideStatus === 'published' ? t('Published guide', '已發布攻略') : t('Draft', '草稿')} · {t(
      `${readiness.dayCount} authored days · ${readiness.stopCount} stops`, `${readiness.dayCount} 個創作日期 · ${readiness.stopCount} 個站點`)}</p>
    {requirements}
    <SavedRights key={revision + ':' + attestationRefresh} guideId={guideId} actorId={actorId} revision={revision} onDenied={invalidate}/>
    <p>{dirty && t('Unsaved guide edits are outside this attestation. ', '攻略有未儲存的修改，不在此聲明範圍內。')}
      <a href={`#${fieldPrefix}-save`}>{t('Review draft controls', '查看草稿操作')}</a></p>
    <p><a href={`#${fieldPrefix}-publish`}>{t('Review rights and confirm publication', '核對權利並確認發布')}</a>
      {' '}{t('Publication requires a rights attestation for the saved revision. The normal publish confirmation and server checks decide whether it can go live.',
        '發布前須為已儲存的版本作出權利聲明。能否發布以原有發布確認及伺服器檢查為準。')}</p>
    <section aria-label={t('Verification facts', '核實資料')}>{verification}</section>
    <PrivateNotes guideId={guideId} actorId={actorId} fieldPrefix={fieldPrefix} payload={payload}
      savedStopIds={savedStopIds} onDenied={invalidate} onUnsavedChange={onUnsavedChange}/>
  </section>;
}

type Phase = 'missing' | 'retryable' | 'loading' | 'unavailable' | 'ready' | 'saving' | 'unconfirmed' | 'conflict' | 'invalid' | 'saved';

type NotesProps = Pick<GuideCompletionProps, 'guideId' | 'actorId' | 'payload' | 'savedStopIds' | 'fieldPrefix' | 'onUnsavedChange'>;

function PrivateNotes({guideId, actorId, payload, savedStopIds, fieldPrefix, onDenied, onUnsavedChange}:
  NotesProps & {onDenied: () => void}) {
  const {t} = useApp();
  const labels = useEvidenceLabels();
  const [sheet, setSheet] = useState<GuideCompletionSheet>();
  const [imported, setImported] = useState<ProposalImport | null>();
  const [phase, setPhase] = useState<Phase>('loading');
  const [editing, setEditing] = useState<EvidenceDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);
  const pending = useRef<CompletionWrite | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const unsaved = dirty || phase === 'saving' || phase === 'unconfirmed' || phase === 'retryable';
  useEffect(() => {
    if (!unsaved) return;
    onUnsavedChange?.(true);
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      onUnsavedChange?.(false);
    };
  }, [unsaved, onUnsavedChange]);

  useEffect(() => {
    const active = ++generation.current;
    async function load() {
      const [evidence, record] = await Promise.all([readCompletion(guideId, actorId), readProposalImport(guideId, actorId)]);
      if (active !== generation.current) return;
      if (evidence.kind === 'denied' || record.kind === 'denied') return onDenied();
      if (evidence.kind === 'missing') {
        pending.current = null;
        return setPhase('missing');
      }
      if (evidence.kind !== 'ready' || record.kind !== 'ready') {
        return setPhase(pending.current ? 'retryable' : 'unavailable');
      }
      setImported(record.data);
      setSheet(evidence.data);
      if (pending.current?.expectedRevision !== evidence.data.revision) pending.current = null;
      setPhase('ready');
    }
    void load();
    return () => { generation.current = active + 1; };
  }, [actorId, guideId, attempt, onDenied]);

  function reload() {
    setPhase('loading');
    setAttempt(value => value + 1);
  }

  const locked = phase !== 'ready' && phase !== 'saved' && phase !== 'invalid';
  const disabled = locked || !!editing;
  const full = sheet?.items.length === 20;
  const stops = currentStops(payload, savedStopIds);
  function stopLabel({dayIndex, stopIndex}: CompletionStop) {
    const day = payload.content.days[dayIndex].offset + 1;
    return t(`Day ${day}, stop ${stopIndex + 1}`, `第 ${day} 日，第 ${stopIndex + 1} 站`);
  }
  const prepared = sheet && buildPrivatePreparation({stops, sheet, imported: imported ?? null});
  const byId = new Map(sheet?.items.map(item => [item.id, item]));
  const newItem = (stopId?: string): EvidenceDraft => ({
    id: crypto.randomUUID(), basis: '', title: '', note: '', stopIds: stopId ? [stopId] : [],
  });

  function open(item: EvidenceDraft) {
    opener.current = document.activeElement as HTMLElement;
    setPhase('ready');
    setEditing(item);
  }

  useEffect(() => {
    if (editing) return;
    opener.current?.focus();
    opener.current = null;
  }, [editing]);

  function close() {
    setEditing(null);
    setDirty(false);
    pending.current = null;
  }

  function cancel() {
    close();
    // Discarding local edits cannot undo a write whose response was lost.
    if (phase === 'unconfirmed' || phase === 'retryable') setPhase('unavailable');
  }

  async function send(write: CompletionWrite) {
    const active = generation.current;
    pending.current = write;
    setPhase('saving');
    const result = await saveCompletion(guideId, actorId, write);
    if (active !== generation.current) return;
    if (result.kind === 'denied') return onDenied();
    if (result.kind === 'unavailable') return setPhase('unconfirmed');
    if (result.kind === 'conflict' || result.kind === 'missing') pending.current = null;
    if (result.kind !== 'ready') return setPhase(result.kind);
    pending.current = null;
    setSheet(result.data);
    setPhase('saved');
    if (editing) close();
  }

  function retrySave() {
    if (pending.current) void send(pending.current);
  }

  function save(items: GuideEvidenceItem[], dismissedImportStops: number[]) {
    if (!sheet || locked) return;
    const previous = pending.current;
    const write = parseCompletionWrite({
      expectedRevision: sheet.revision, requestId: previous?.requestId ?? crypto.randomUUID(), items, dismissedImportStops,
    });
    if (!write) return setPhase('invalid');
    if (previous && !sameValue(previous, write)) write.requestId = crypto.randomUUID();
    void send(write);
  }

  function saveItem(next: GuideEvidenceItem) {
    if (!sheet) return;
    const items = byId.has(next.id) ? sheet.items.map(item => item.id === next.id ? next : item) : [...sheet.items, next];
    save(items, sheet.dismissedImportStops.filter(index => index !== next.importedStopIndex));
  }

  function dismiss(index: number, undo: boolean) {
    if (!sheet || (!undo && !window.confirm(t('Mark this reference as not using?', '確認不採用這項參考資料？')))) return;
    save(sheet.items, undo ? sheet.dismissedImportStops.filter(value => value !== index) : [...sheet.dismissedImportStops, index]);
  }

  const titles = (ids: string[]) => ids.map(id => <li key={id}>
    <a href={`#evidence-${id}`}><bdi>{byId.get(id)?.title}</bdi></a>
  </li>);
  const originalUrl = (item: EvidenceDraft) => item.importedStopIndex === undefined
    ? undefined : imported?.proposal.stops[item.importedStopIndex]?.sourceUrl;

  return <section aria-labelledby="guide-preparation">
    <h3 id="guide-preparation">{t('Private preparation', '私人準備工作')}</h3>
    <p>{t('These reminders are optional. Use Sources and the rights attestation separately for publication.',
      '以下提示只供參考。發布時仍須另行處理「來源」及權利聲明。')}</p>
    {sheet && <p>{t(`Evidence revision ${sheet.revision}`, `私人資料版本 ${sheet.revision}`)} · {sheet.items.length} / 20</p>}
    {phase === 'loading' && <p aria-live="polite" aria-atomic="true">{t('Checking private evidence and references…', '正在核對私人資料及參考連結…')}</p>}
    {phase === 'missing' && <p role="alert">{t('The saved draft was not found. Saving is unavailable.',
      '找不到已儲存的草稿，無法儲存。')}{editing && t(' You can copy your input and cancel.', '你可以複製輸入的內容，然後取消。')}</p>}
    {(phase === 'unavailable' || phase === 'retryable') && <div className="k-actions">
      <p role="alert">{phase === 'retryable'
        ? t('Save unconfirmed. Reload failed and the saved revision is unknown.', '儲存結果未確認。重新載入失敗，已儲存的版本未知。')
        : t('Could not check private evidence or imported references. Review status is unknown.',
          '未能核對私人資料或匯入的參考連結，審閱狀態未知。')}</p>
      <button type="button" className="k-btn" onClick={reload}>{t('Retry', '重試')}</button>
    </div>}
    {phase === 'retryable' && <button type="button" className="k-btn" onClick={retrySave}>
      {t('Retry save', '重試儲存')}
    </button>}
    {prepared && <>
      {prepared.stops.map(stop => <details key={stop.stopId ?? `pending-${stop.dayIndex}-${stop.stopIndex}`}
        style={{paddingBlock: 10, borderBlockStart: '1px solid var(--k-line)'}}>
        <summary style={{cursor: 'pointer'}}>
          {stopLabel(stop)}
          {' · '}<bdi>{stop.title || t('Untitled stop', '未命名站點')}</bdi>
          {' · '}{stop.evidenceIds.length ? t(`${stop.evidenceIds.length} attached`, `已連結 ${stop.evidenceIds.length} 項資料`)
            : t('No private evidence', '未有私人資料')}
          {' · '}{stop.placeId ? t('Place linked', '已連結地點') : t('No Place linked', '未連結地點')}
        </summary>
        <p dir="auto">{stop.description.trim() || t('No description yet', '尚未填寫描述')}</p>
        <a href={`#${fieldPrefix}-stop-${stop.dayIndex}-${stop.stopIndex}`}>{t('Edit stop', '編輯站點')}</a>
        {!stop.stopId && <p>{t('Save the draft first to attach evidence to this stop.', '請先儲存草稿，才可連結私人資料至此站。')}</p>}
        {stop.importedReference && <p>
          {t('Unverified assistant reference', '未經核實的助手參考')} · <ReviewState state={stop.importedReference.state}/>
          {' · '}<EvidenceLink url={stop.importedReference.url}/>
        </p>}
        {stop.evidenceIds.map(id => {
          const item = byId.get(id)!;
          return <div key={id}>
            <p><a href={`#evidence-${id}`}><bdi>{item.title}</bdi></a> · {labels[item.basis]}</p>
            <p dir="auto">{item.note}</p>
          </div>;
        })}
      </details>)}
      {prepared.unattachedEvidenceIds.length > 0 && <>
        <h4>{t('Unattached links', '已失效的站點連結')} · {prepared.unattachedEvidenceIds.length}</h4>
        <ul>{titles(prepared.unattachedEvidenceIds)}</ul>
      </>}
      {prepared.referenceOnlyItemIds.length > 0 && <>
        <h4>{t('Reference only · get permission before reuse', '僅供參考 · 重用前須取得許可')} · {prepared.referenceOnlyItemIds.length}</h4>
        <ul>{titles(prepared.referenceOnlyItemIds)}</ul>
      </>}
    </>}
    {imported && <ImportedReferences record={imported} prepared={prepared} sheet={sheet} disabled={disabled}
      full={full} dismiss={dismiss} create={(index, stopId) => open({...newItem(stopId), importedStopIndex: index})}/>}
    {sheet && <>
      <h4>{t('Private evidence', '私人資料')}</h4>
      <button type="button" className="k-btn" disabled={disabled || full} onClick={() => open(newItem())}>
        {t('Add evidence', '新增私人資料')}
      </button>
      {full && <p>{t('Remove an item to add another. The limit is 20.', '最多可儲存 20 項，請先移除一項再新增。')}</p>}
      {editing && <EvidenceItemForm initial={editing} stops={stops} stopLabel={stopLabel} originalUrl={originalUrl(editing)}
        savedItem={byId.get(editing.id)} locked={locked} saving={phase === 'saving'} onDirty={setDirty} onSave={saveItem} onClose={cancel}/>}
      {phase === 'saving' && <p role="status">{t('Saving private evidence…', '正在儲存私人資料…')}</p>}
      {phase === 'saved' && <p role="status">{t('Private evidence saved.', '私人資料已儲存。')}</p>}
      {phase === 'invalid' && <p role="alert">{t('Check the evidence limits and stop links before saving again.',
        '請核對資料上限及站點連結，再次儲存。')}</p>}
      {(phase === 'conflict' || phase === 'unconfirmed') && <div className="k-actions">
        <p role="alert">{phase === 'conflict'
          ? t('Save conflict. Reload the latest evidence and review your input before saving again.',
            '儲存版本有衝突。請重新載入最新資料，核對輸入後再儲存。')
          : t('Save unconfirmed. Your input is kept. Retry the same request or reload to review the saved evidence.',
            '儲存結果未確認，已保留輸入。請重試同一請求或重新載入以核對已儲存的資料。')}</p>
        {phase === 'unconfirmed' && <button type="button" className="k-btn" onClick={retrySave}>
          {t('Retry save', '重試儲存')}
        </button>}
        <button type="button" className="k-btn" onClick={reload}>{t('Reload evidence', '重新載入私人資料')}</button>
      </div>}
      {sheet.items.map(item => {
        const origin = originalUrl(item);
        return <article key={item.id} id={`evidence-${item.id}`} tabIndex={-1}
          style={{borderBlockStart: '1px solid var(--k-line)', marginTop: 16, paddingBlock: 12}}>
          <h5 dir="auto">{item.title}</h5>
          <p>{labels[item.basis]} · {item.stopIds.length
            ? t(`Stop links · ${item.stopIds.length}`, `站點連結 · ${item.stopIds.length}`) : t('Whole guide', '整份攻略')}</p>
          <p dir="auto">{item.note}</p>
          {item.rightsNote && <p>{t('Rights note', '權利說明')} · <bdi>{item.rightsNote}</bdi></p>}
          {item.url && <p><EvidenceLink url={item.url}/></p>}
          {origin && <p>{t('Unverified assistant reference', '未經核實的助手參考')} · <EvidenceLink url={origin}/></p>}
          <div className="k-actions">
            <button type="button" className="k-btn" disabled={disabled} onClick={() => open(item)}>
              {t('Edit evidence', '編輯私人資料')}
            </button>
            <button type="button" className="k-btn" disabled={disabled} onClick={() => {
              if (window.confirm(t('Remove this private evidence?', '移除此項私人資料？'))) {
                save(sheet.items.filter(entry => entry.id !== item.id), sheet.dismissedImportStops);
              }
            }}>{t('Remove evidence', '移除私人資料')}</button>
          </div>
        </article>;
      })}
    </>}
  </section>;
}

function ReviewState({state}: {state: 'unreviewed' | 'reviewed' | 'not-using'}) {
  const {t} = useApp();
  if (state === 'reviewed') return t('Reviewed into evidence', '已審閱並建立私人資料');
  if (state === 'not-using') return t('Not using', '不採用');
  return t('Unreviewed', '尚未審閱');
}

function ImportedReferences({record, prepared, sheet, disabled, full, dismiss, create}: {
  record: ProposalImport;
  prepared?: PrivatePreparation;
  sheet?: GuideCompletionSheet;
  disabled: boolean;
  full: boolean;
  dismiss: (index: number, undo: boolean) => void;
  create: (index: number, stopId?: string) => void;
}) {
  const {t} = useApp();
  const {proposal, associations, stopIds} = record;
  return <details data-testid="guide-proposal-import" style={{marginBlock: 16}}>
    <summary style={{cursor: 'pointer'}}>
      {t('Imported proposal references', '匯入提案的參考資料')}
      {prepared && ` · ${t('Unreviewed', '尚未審閱')} ${prepared.unreviewedImportedStopIndexes.length}`}
    </summary>
    <p>{t('Private assistant proposal. Check each reference and confirm reuse rights separately.',
      '這是助手提供的私人提案。請逐一核對參考資料，並另行確認使用權。')}</p>
    <p><bdi>{proposal.title}</bdi> · <bdi>{proposal.city}</bdi></p>
    <p dir="auto">{proposal.summary}</p>
    <ol>{proposal.stops.map((stop, index) => {
      const place = associations.find(choice => choice.stopIndex === index);
      const current = prepared?.stops.find(entry => entry.stopId === stopIds[index]);
      const dismissed = sheet?.dismissedImportStops.includes(index) === true;
      const reviewed = sheet?.items.some(item => item.importedStopIndex === index);
      return <li key={index}>
        <strong><bdi>{stop.name}</bdi></strong>
        <p dir="auto">{stop.note}</p>
        <p>{t('Kinnso Place', 'Kinnso 地點')} · {place
          ? <><bdi>{place.title}</bdi> · <bdi>{place.city}</bdi> · <bdi>{place.country}</bdi></>
          : t('Not linked', '未連結')}</p>
        {stop.sourceUrl && isValidEvidenceUrl(stop.sourceUrl) && <>
          <p><EvidenceLink url={stop.sourceUrl} assistant/></p>
          {sheet && <>
            <p><ReviewState state={reviewed ? 'reviewed' : dismissed ? 'not-using' : 'unreviewed'}/>
              {' · '}{current ? <bdi>{current.title}</bdi> : t('No matching saved stop', '沒有相符的已儲存站點')}</p>
            <div className="k-actions">
              <button type="button" className="k-btn" disabled={disabled || full}
                onClick={() => create(index, current?.stopId ?? undefined)}>
                {t('Create private evidence', '建立私人資料')}
              </button>
              {!reviewed && <button type="button" className="k-btn" disabled={disabled} onClick={() => dismiss(index, dismissed)}>
                {dismissed ? t('Undo', '復原') : t('Not using', '不採用')}
              </button>}
            </div>
          </>}
        </>}
      </li>;
    })}</ol>
  </details>;
}
