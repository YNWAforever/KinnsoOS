import {useState} from 'react';
import type {Draft} from '../../../../lib/newsroom/contracts';
import {fieldNames, languages, limits, type Article, type T} from './model';
import type {Desk, Task} from './client';
import {Dialog} from './Controls';
import s from './editorial.module.css';

type TextField = 'title' | 'description' | 'body';
export function Assist({api, t, doc, apply, close}: {
  api: Desk; t: T; doc: Article; apply: (changes: Partial<Draft>) => void; close: () => void;
}) {
  const {draft, source, detail: {edition}} = doc;
  const [task, setTask] = useState<Task>(source ? 'translate' : 'headline');
  const [field, setField] = useState<TextField>('title');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [suggestion, setSuggestion] = useState('');
  const translate = task === 'translate';
  const target = translate ? field : task === 'headline' ? 'title' : task === 'description' ? 'description' : 'body';
  const input = translate && source ? source : {...edition, draft};
  const from = translate ? field : 'body';
  const [excerpt, setExcerpt] = useState<string>();
  const text = excerpt ?? input.draft[from];
  const names = fieldNames(t);
  const limit = limits[target];
  const partial = task === 'rewrite' && text !== draft.body;
  const unique = partial && text.trim() && draft.body.split(text).length === 2;
  const replacement = unique ? draft.body.replace(text, () => suggestion) : suggestion;
  const append = target === 'body' && translate && !!source && !!draft.body.trim();
  const appended = draft.body.trimEnd() + '\n\n' + suggestion;

  function reset() {
    setConsent(false); setSuggestion(''); setError('');
  }
  async function generate() {
    if (!consent || busy || !text.trim() || text.length > 6000) return;
    setBusy(true);
    reset();
    try {
      const result = await api.assist(task, edition.locale, text);
      if (!result.suggestion?.trim()) throw Error();
      setSuggestion(result.suggestion);
    } catch {
      setError(t('No suggestion received. Check the text length and service availability before trying again.', '未收到建議。請確認文字長度及服務狀態後再試。'));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog t={t} title={t('AI suggestions', 'AI 建議')} close={close} busy={busy}>
    <fieldset disabled={busy} className={s.stack}>
      <label>{t('Task', '任務')}
        <select value={task} onChange={e => {reset(); setExcerpt(undefined); setTask(e.target.value as Task);}}>
          <option value="headline">{t('Suggest a headline', '建議標題')}</option>
          <option value="description">{t('Summarize the article', '撰寫摘要')}</option>
          <option value="rewrite">{t('Rewrite the body', '改寫內文')}</option>
          <option value="translate">{t('Translate into the editing language', '翻譯成編輯語言')}</option>
        </select>
      </label>
      {translate && <label>{t('Source field', '原文字段')}
        <select value={field} onChange={e => {reset(); setExcerpt(undefined); setField(e.target.value as TextField);}}>
          {(['title', 'description', 'body'] as const).map(f => <option key={f} value={f}>{names[f]}</option>)}
        </select>
      </label>}
      <label>{t('Private text to send', '將傳送的私人文字')} · {languages[input.locale]} · {names[from]}
        <textarea rows={5} value={text} autoComplete="off" lang={input.locale}
          onChange={e => {reset(); setExcerpt(e.target.value);}}/>
        <small>{text.length} / 6,000 · {t('Edit the excerpt here without changing your draft.', '在此修改節錄不會改動草稿。')}</small>
      </label>
      <strong>→ {languages[edition.locale]} · {names[target]}</strong>
      {!text.trim() ? <p>{t('Add text to the source field first.', '請先填寫原文字段。')}</p> :
        <label className={s.check}>
          <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}/>
          {t('I agree to send the private text shown above, the task and target language to the configured external AI provider for this request. Usage charges may apply.',
            '我同意這次將上方的私人文字、任務及目標語言傳送至設定的外部 AI 供應商。每次使用可能產生費用。')}
        </label>}
      <button disabled={!text.trim() || text.length > 6000 || !consent} onClick={generate}>
        {busy ? t('Requesting…', '正在請求…') : t('Request suggestion', '取得建議')}
      </button>
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {suggestion && <>
      <label>{t('Review suggestion', '檢查建議')} · {names[target]}
        <textarea rows={6} value={suggestion} lang={edition.locale} onChange={e => setSuggestion(e.target.value)}/>
      </label>
      {Array.from(suggestion).length > limit && <p role="alert">{t('Shorten to', '請縮短至')} {limit} {t('characters', '字')}</p>}
      <p>{partial ? (unique ?
        t('Only the matching excerpt will change.', '只會更新符合的節錄。') :
        t('Select an exact, unique passage from the article before replacing it.', '請先選取與內文完全相符且未重複的段落。')) :
        t('Review the facts and wording. Applying replaces the target field.', '請核實資料和用詞。套用後會取代目標欄位。')}</p>
      {append && <button disabled={!suggestion.trim() || Array.from(appended).length > limit}
        onClick={() => apply({body: appended})}>{t('Append translated passage', '附加翻譯段落')}</button>}
      <button className={s.orange} disabled={!suggestion.trim() || Array.from(replacement).length > limit || (partial && !unique)}
        onClick={() => {
          if (append && !window.confirm(t('Replace the existing translation?', '取代目前的譯文？'))) return;
          apply({[target]: replacement});
        }}>{t('Apply suggestion', '套用建議')}</button>
    </>}
  </Dialog>;
}
