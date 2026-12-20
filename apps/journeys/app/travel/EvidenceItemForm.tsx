import {useEffect, useRef, useState, type FormEvent} from 'react';
import type {CompletionStop} from '../../lib/guide-completion/checklist';
import {isValidEvidenceUrl, parseCompletionSheet, type GuideEvidenceItem} from '../../lib/guide-completion/contracts';
import {sameValue} from '../../lib/studio/contracts';
import {useApp} from './ui';

export type EvidenceDraft = Omit<GuideEvidenceItem, 'basis'> & {basis: GuideEvidenceItem['basis'] | ''};

export function EvidenceLink({url, assistant = false}: {url: string; assistant?: boolean}) {
  const {t} = useApp();
  if (!isValidEvidenceUrl(url)) return null;
  return <a href={url} target="_blank" rel="noopener noreferrer" style={{textDecoration: 'underline'}}>
    {assistant && t('Unverified assistant reference · ', '未經核實的助手參考 · ')}<bdi dir="ltr">{url}</bdi>
  </a>;
}

export function useEvidenceLabels() {
  const {t} = useApp();
  return {
    own: t('Own note', '個人筆記'),
    licensed: t('Licensed or permitted material', '已獲授權或許可的材料'),
    reference: t('Reference only', '僅供參考'),
  };
}

export function EvidenceItemForm({initial, originalUrl, stops, stopLabel, savedItem, locked: recovering, saving, onDirty, onSave, onClose}: {
  initial: EvidenceDraft;
  originalUrl?: string;
  stops: CompletionStop[];
  stopLabel: (stop: CompletionStop) => string;
  savedItem?: GuideEvidenceItem;
  locked: boolean;
  saving: boolean;
  onDirty: (dirty: boolean) => void;
  onSave: (item: GuideEvidenceItem) => void;
  onClose: () => void;
}) {
  const {t} = useApp();
  const labels = useEvidenceLabels();
  const titleInput = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const savedStops = stops.filter(stop => stop.stopId !== null);
  const missing = draft.stopIds.filter(id => !savedStops.some(stop => stop.stopId === id));
  // Keep the version the editor started from until the creator explicitly
  // accepts the new baseline. Reloading another item needs no resolution.
  const [baseline, setBaseline] = useState(savedItem);
  const changed = !sameValue(baseline, savedItem);
  const locked = recovering || changed;
  const dirty = !sameValue(baseline ?? initial, draft) || (!!initial.basis && !baseline);
  useEffect(() => { titleInput.current?.focus(); }, []);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  function update(fields: Partial<EvidenceDraft>) {
    setDraft({...draft, ...fields});
    setError('');
  }

  function detach(id: string) {
    update({stopIds: draft.stopIds.filter(current => current !== id)});
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (locked) return;
    if (!draft.basis || !draft.title.trim() || !draft.note.trim()) {
      return setError(t('Choose a basis and enter a title and private note.', '請選擇資料依據，並填寫標題和私人筆記。'));
    }
    if (draft.basis === 'licensed' && !draft.rightsNote?.trim()) {
      return setError(t('Describe your permission in the rights note.', '請在權利說明中填寫你獲得的許可。'));
    }
    if (draft.url && !isValidEvidenceUrl(draft.url)) {
      return setError(t('Use an HTTPS URL without spaces or credentials.', '請輸入不含空格或登入資料的 HTTPS 網址。'));
    }
    if (missing.some(id => !savedItem?.stopIds.includes(id))) {
      return setError(t('Detach the missing stop before saving this new link.', '請先解除已移除站點的連結，再儲存新資料。'));
    }
    const item = {...draft};
    if (!item.url) delete item.url;
    if (item.basis !== 'licensed') delete item.rightsNote;
    const parsed = parseCompletionSheet({revision: 1, items: [item], dismissedImportStops: []});
    if (!parsed) {
      return setError(t('Check the character limits and remove line breaks or control characters.',
        '請核對字數上限，並移除換行及控制字元。'));
    }
    onSave(parsed.items[0]);
  }

  return <form id="guide-evidence-form" aria-label={t('Private evidence', '私人資料')}
    onSubmit={submit} noValidate autoComplete="off">
    <fieldset className="k-form" disabled={saving} style={{minWidth: 0, margin: 0, padding: 0, border: 0}}>
      <legend>{savedItem ? t('Edit evidence', '編輯私人資料') : t('Add evidence', '新增私人資料')}</legend>
      {changed && !recovering && <div>
        <p role="alert">{savedItem
          ? t('This item changed elsewhere. Saving your version will replace all its fields. Cancel to keep the saved version.',
            '此項資料已在別處更改。儲存你的版本會取代所有欄位。取消即可保留已儲存的版本。')
          : t('This item was deleted elsewhere. Cancel to leave it deleted.', '此項資料已在別處刪除。取消即可保留刪除狀態。')}</p>
        {savedItem && <a href={`#evidence-${savedItem.id}`}>{t('Review saved version', '查看已儲存的版本')}</a>}
        <button type="button" className="k-btn" onClick={() => setBaseline(savedItem)}>
          {savedItem ? t('Keep my version for editing', '保留我的版本繼續編輯') : t('Restore for editing', '還原並繼續編輯')}
        </button>
      </div>}
      {originalUrl && <p><EvidenceLink url={originalUrl} assistant/></p>}
      <div>
        <label>{t('Evidence title', '資料標題')}
          <input ref={titleInput} readOnly={locked} required dir="auto" value={draft.title} maxLength={400} aria-describedby="evidence-title-limit"
            onChange={event => update({title: event.target.value})}/>
        </label>
        <small id="evidence-title-limit">{Array.from(draft.title.trim()).length} / 200</small>
      </div>
      <div>
        <label htmlFor="evidence-basis">{t('Basis', '資料依據')}</label>
        <select id="evidence-basis" disabled={locked} required value={draft.basis} onChange={event => update({basis: event.target.value as EvidenceDraft['basis']})}>
          <option disabled value="">{t('Choose a basis', '選擇資料依據')}</option>
          {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {draft.basis === 'reference' && <p>{t('For background reading only. Reuse requires separate permission.',
        '只供查閱背景資料。如要重用，須另行取得許可。')}</p>}
      <div>
        <label htmlFor="evidence-note">{t('Private note', '私人筆記')}</label>
        <textarea id="evidence-note" readOnly={locked} required dir="auto" rows={4} maxLength={8000} value={draft.note} aria-describedby="evidence-note-limit"
          onChange={event => update({note: event.target.value})}/>
        <small id="evidence-note-limit">{Array.from(draft.note.trim()).length} / 4,000</small>
      </div>
      {draft.basis === 'licensed' && <div>
        <label htmlFor="evidence-rights">{t('Rights note', '權利說明')}</label>
        <textarea id="evidence-rights" readOnly={locked} required dir="auto" rows={3} maxLength={2000} value={draft.rightsNote ?? ''} aria-describedby="evidence-rights-limit"
          onChange={event => update({rightsNote: event.target.value})}/>
        <small id="evidence-rights-limit">{Array.from(draft.rightsNote?.trim() ?? '').length} / 1,000</small>
      </div>}
      <div>
        <label>{t('HTTPS URL (optional)', 'HTTPS 網址（選填）')}
          <input inputMode="url" readOnly={locked} dir="ltr" maxLength={1000} value={draft.url ?? ''} aria-describedby="evidence-url-limit"
            onChange={event => update({url: event.target.value})}/>
        </label>
        <small id="evidence-url-limit">{Array.from(draft.url ?? '').length} / 500</small>
      </div>
      <fieldset style={{minWidth: 0}} disabled={locked}>
        <legend>{t('Attach to saved stops', '連結至已儲存的站點')}</legend>
        <p>{t('Leave all unchecked for a whole-guide note.', '全部留空即可將筆記套用於整份攻略。')}</p>
        {savedStops.length < stops.length && <p>{t('Save the draft first to include stops without a saved ID.',
          '請先儲存草稿，才可選擇尚未有已儲存識別碼的站點。')}</p>}
        {savedStops.map(stop => {
          const {stopId} = stop;
          return stopId && <label key={stopId} className="k-check-label">
            <input type="checkbox" checked={draft.stopIds.includes(stopId)}
              onChange={event => event.target.checked ? update({stopIds: [...draft.stopIds, stopId]}) : detach(stopId)}/>
            <span>{stopLabel(stop)} · <bdi>{stop.title}</bdi></span>
          </label>;
        })}
        {missing.map(id => <div key={id}>
          <p>{t('Unattached', '未連結')} · {id}</p>
          <button type="button" className="k-btn" onClick={() => detach(id)}>{t('Detach missing stop', '解除已移除站點的連結')}</button>
        </div>)}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="k-actions">
        <button type="submit" disabled={locked} className="k-btn primary">{t('Save evidence', '儲存私人資料')}</button>
        <button type="button" className="k-btn" onClick={() => {
          if ((!dirty && !locked) || window.confirm(t('Discard your unsaved evidence edits?', '放棄未儲存的私人資料修改？'))) onClose();
        }}>{t('Cancel', '取消')}</button>
      </div>
    </fieldset>
  </form>;
}
