import {useRef} from 'react';
import type {Draft, Key} from '../../../../lib/newsroom/contracts';
import {categories, changedOriginal, fieldNames, languages, limits, requiredFields, tooLong, validSlug, type Article, type T} from './model';
import {Icon, Language} from './Controls';
import {Cover} from './Photos';
import s from './editorial.module.css';

type Props = {
  doc: Article; t: T; aiEnabled: boolean; busy: boolean;
  update: (fields: Partial<Draft>) => void;
  identify: (changes: Partial<Key>) => void;
  switchLanguage: (locale: Key['locale']) => void;
  photos: () => void; remove: () => void; assist: () => void;
};
export function ArticleEditor({doc, t, busy, aiEnabled, update, identify, switchLanguage, photos, remove, assist}: Props) {
  const {detail: {edition, languages: available}, source, draft, fresh, photo} = doc;
  const names = fieldNames(t);
  const body = useRef<HTMLTextAreaElement>(null);
  const details = useRef<HTMLHeadingElement>(null);
  const missing = requiredFields(draft);
  const long = tooLong(draft);
  function heading(level: number) {
    const el = body.current!;
    const pos = el.selectionStart;
    const start = draft.body.slice(0, pos).lastIndexOf('\n') + 1;
    const rest = draft.body.slice(start);
    const prefix = '#'.repeat(level) + ' ';
    const old = rest.match(/^#{2,3} /)?.[0] ?? '';
    const end = rest.indexOf('\n');
    const before = draft.body.slice(0, start);
    const above = before && !before.endsWith('\n\n') ? '\n' : '';
    const below = end !== -1 && rest[end + 1] !== '\n' ? '\n' : '';
    const replacement = old === prefix ? '' : above + prefix;
    const line = end === -1 ? rest : rest.slice(0, end);
    const after = end === -1 ? '' : (replacement ? below : '') + rest.slice(end);
    update({body: before + replacement + line.slice(old.length) + after});
    const caret = Math.max(start, pos - old.length) + replacement.length;
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(caret, caret));
  }

  return <fieldset className={s.canvas} disabled={busy}>
    <div className={s.paper}>
      <div className={s.between}>
        <div className={s.row}>
          <Icon name="globe"/>
          <strong>{t('Editing', '編輯語言')}</strong>
          <Language label={t('Editing language', '編輯語言')} value={edition.locale} t={t}
            change={switchLanguage} available={available}/>
        </div>
        <div className={s.row}>
          <button className={s.jump} onClick={() => details.current?.focus()}>{t('Details & cover', '資料及封面')} ↓</button>
          {aiEnabled && <button className={s.tint} onClick={assist}><Icon name="assist"/>{t('AI suggestions', 'AI 建議')}</button>}
        </div>
      </div>
      {source && <details className={s.reference} open>
        <summary>{t('Source', '原文')} · {languages[source.locale]} → {languages[edition.locale]}</summary>
        <div lang={source.locale}>
          <strong>{source.draft.title}</strong>
          <p>{source.draft.description}</p>
          <p>{source.draft.author}</p>
          <p>{source.draft.body}</p>
        </div>
      </details>}
      <textarea className={s.title} aria-label={names.title} value={draft.title} lang={edition.locale} rows={1}
        autoComplete="off" placeholder={t('Article title', '文章標題')}
        onChange={e => update({title: e.target.value.replace(/\n/g, ' ')})}/>
      <textarea className={s.deck} aria-label={names.description} lang={edition.locale} value={draft.description}
        rows={2} autoComplete="off" placeholder={t('Write a short description…', '撰寫簡短摘要…')}
        onChange={e => update({description: e.target.value.replace(/\n/g, ' ')})}/>
      <div className={s.format}>
        <strong>{names.body}</strong>
        {[2, 3].map(level => <button key={level} onClick={() => heading(level)}
          title={t('Toggle heading level ', '切換標題層級 ') + level}>H{level}</button>)}
        <small>{Array.from(draft.body).length.toLocaleString('en')} / 150,000</small>
      </div>
      {edition.imported && <p className={changedOriginal(doc) ? s.warning : s.note} role="status">
        {changedOriginal(doc)
          ? t('Changed sections can lose formatting and inline links. The original source is preserved.',
            '已修改的段落可能失去格式和行內連結。原始來源會保留。')
          : t('Keep the body unchanged to preserve original formatting and links.', '保留原有內文即可保留原文格式和連結。')}
        {changedOriginal(doc) && <button onClick={() => {
          if (window.confirm(t('Discard your body edits?', '放棄對內文的修改？'))) update({body: edition.draft.body});
        }}>{t('Undo body edits', '還原內文')}</button>}
      </p>}
      <textarea className={s.body} ref={body} lang={edition.locale} aria-label={names.body} value={draft.body}
        autoComplete="off" rows={14} aria-describedby="body-format" onChange={e => update({body: e.target.value})}
        placeholder={t('Start writing…', '開始撰寫…')}/>
      <small id="body-format">{t('Leave a blank line between paragraphs. Use ## or ### and a space for headings, with blank lines around them.',
        '段落之間留一空行。標題以 ## 或 ### 加空格開始，前後各留一空行。')}</small>
    </div>
    <div className={s.inspector}>
      <section className={s.stack}>
        <h2 tabIndex={-1} ref={details}>{t('Article details', '文章資料')}</h2>
        <button className={s.jump} onClick={() => body.current?.focus()}>↑ {t('Back to writing', '返回內文')}</button>
        {fresh ? <>
          <label>{t('Category', '分類')}
            <select value={edition.category} onChange={e => identify({category: e.target.value as Key['category']})}>
              {Object.entries(categories(t)).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </label>
          <label>{t('Article ID', '文章識別碼')}
            <input value={edition.slug} onChange={e => identify({slug: e.target.value})} autoComplete="off"
              placeholder="kyoto-in-spring" spellCheck={false} autoCapitalize="none"
              aria-invalid={!!edition.slug && !validSlug(edition.slug)} aria-describedby="slug-hint"/>
          </label>
          <small id="slug-hint">{edition.slug && !validSlug(edition.slug)
            ? t('Choose another ID. Use up to 116 letters (A–Z), digits, underscores or hyphens. Start with a letter or digit.',
              '請改用其他識別碼。以英文字母或數字開頭，可含底線及連字號，最多 116 個字元。')
            : t('Use a unique lowercase ID. Category and ID are fixed after saving.', '請使用獨有的小寫識別碼。儲存後分類及識別碼便無法更改。')}</small>
        </> : <div><strong>{categories(t)[edition.category]}</strong><p className={s.slug}>{edition.slug}</p></div>}
        <label>{names.author}
          <input value={draft.author} autoComplete="off" lang={edition.locale} onChange={e => update({author: e.target.value})}/>
        </label>
      </section>
      <section className={s.stack}>
        <h2>{t('Cover photo', '封面相片')}</h2>
        {photo && <>
          <Cover photo={photo} alt={draft.alt}/>
          <small>{photo.credit} · {photo.license}</small>
          {photo.retired && <p role="alert">{t('Retired photo. Select a replacement.', '相片已停用，請更換。')}</p>}
        </>}
        {edition.imported && !draft.photoId &&
          <p className={s.note}>{t('The original cover stays in place unless you replace it.', '如未選取新相片，將保留原有封面。')}</p>}
        <button className={draft.photoId ? '' : s.addPhoto} onClick={photos}><Icon name="photo"/>
          {draft.photoId ? t('Change photo', '更換相片') : t('Choose photo', '選擇相片')}
        </button>
        {draft.photoId && <>
          <label>{names.alt}
            <textarea rows={3} value={draft.alt} autoComplete="off" lang={edition.locale} onChange={e => update({alt: e.target.value})}/>
          </label>
          <button onClick={remove}>{edition.imported ? t('Use original cover', '使用原有封面') : t('Remove photo', '移除相片')}</button>
        </>}
      </section>
      {long && <p role="alert">{names[long]} · {t('Maximum characters', '字數上限')} {limits[long]}</p>}
      {!!missing.length && <p className={s.note}>{t('Needed for review', '送審前請填寫')} · {missing.map(k => names[k]).join(' · ')}</p>}
    </div>
  </fieldset>;
}
